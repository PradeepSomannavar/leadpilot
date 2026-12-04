import { createHmac } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  insert: null as Record<string, unknown> | null,
  erroInsert: null as { code: string; message: string } | null,
  rpcs: [] as Array<{ name: string; args: Record<string, unknown> }>,
  marcacoes: [] as Array<Record<string, unknown>>,
  pausas: [] as Array<Record<string, unknown>>,
  auditorias: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/lib/channels/contato-por-telefone", () => ({
  encontrarContatoPorTelefone: async () => null,
}));
vi.mock("@/lib/escalacao/numero-interno-de-aviso", () => ({
  ehNumeroInternoDeAviso: async () => false,
  registrarMensagemIgnorada: async () => undefined,
}));
vi.mock("@/lib/channels/marcar-conversa", () => ({
  marcarConversaComMensagem: async (_a: unknown, args: Record<string, unknown>) => {
    state.marcacoes.push(args);
  },
}));
vi.mock("@/lib/escalacao/atendimento-manual", () => ({
  pausarIaPorAtendimentoManual: async (_a: unknown, input: Record<string, unknown>) => {
    state.pausas.push(input);
    return true;
  },
}));
vi.mock("@/lib/audit", () => ({
  audit: async (entry: Record<string, unknown>) => {
    state.auditorias.push(entry);
  },
}));

import { ingestMetaEcho } from "@/lib/channels/meta/ingest";
import { parseMetaWebhook, type OutboundEchoEvent } from "@/lib/channels/meta/webhook";

function envelopeOfEcos(ecos: unknown[]) {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba-1",
        changes: [
          {
            field: "smb_message_echoes",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "5511300000000", phone_number_id: "phone-1" },
              message_echoes: ecos,
            },
          },
        ],
      },
    ],
  };
}

function adminFalse(): SupabaseClient {
  const from = (table: string) => {
    if (table === "channel_sessions") {
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        is: () => chain,
        maybeSingle: async () => ({ data: { id: "session-1", organization_id: "org-1" }, error: null }),
      };
      return chain;
    }
    if (table === "messages") {
      return {
        insert: (payload: Record<string, unknown>) => {
          state.insert = payload;
          return {
            select: () => ({
              maybeSingle: async () =>
                state.erroInsert
                  ? { data: null, error: state.erroInsert }
                  : { data: { id: "message-1" }, error: null },
            }),
          };
        },
      };
    }
    throw new Error(`tabela inesperada: ${table}`);
  };
  const rpc = async (name: string, args: Record<string, unknown>) => {
    state.rpcs.push({ name, args });
    if (name === "fn_upsert_wa_contact") return { data: "contact-1", error: null };
    if (name === "fn_upsert_wa_conversation") return { data: "conversation-1", error: null };
    return { data: null, error: null };
  };
  return { from, rpc } as unknown as SupabaseClient;
}

const ECHO_TEXT: OutboundEchoEvent = {
  kind: "outbound_echo",
  wabaId: "waba-1",
  phoneNumberId: "phone-1",
  externalId: "wamid.ECO1",
  to: "5519999999999",
  sentAt: new Date("2026-09-24T12:00:00.000Z"),
  type: "text",
  text: "Já te respondo pelo celular",
  media: null,
};

beforeEach(() => {
  state.insert = null;
  state.erroInsert = null;
  state.rpcs = [];
  state.marcacoes = [];
  state.pausas = [];
  state.auditorias = [];
});

describe("parser: smb_message_echoes becomes output event", () => {
  it("text sent by the app becomes `outbound_echo` with the customer in `to`", () => {
    const events = parseMetaWebhook(
      envelopeOfEcos([
        {
          from: "5511300000000",
          to: "5519999999999",
          id: "wamid.ECO1",
          timestamp: "1790000000",
          type: "text",
          text: { body: "Olá, tudo bem?" },
        },
      ]) as never,
    );
    expect(events).toEqual([
      {
        kind: "outbound_echo",
        wabaId: "waba-1",
        phoneNumberId: "phone-1",
        externalId: "wamid.ECO1",
        to: "5519999999999",
        sentAt: new Date(1790000000 * 1000),
        type: "text",
        text: "Olá, tudo bem?",
        media: null,
      },
    ]);
  });

  it("Media sent by the app displays the pointer and caption as text", () => {
    const [e] = parseMetaWebhook(
      envelopeOfEcos([
        {
          to: "5519999999999",
          id: "wamid.ECO2",
          timestamp: "1790000000",
          type: "image",
          image: { id: "media-9", mime_type: "image/jpeg", caption: "segue a foto" },
        },
      ]) as never,
    );
    expect(e).toMatchObject({
      kind: "outbound_echo",
      type: "image",
      text: "segue a foto",
      media: { id: "media-9", mime: "image/jpeg", url: null, voice: false },
    });
  });

  it("contact card (`contacts`) becomes `contact` with the name, as in the received", () => {


    const [e] = parseMetaWebhook(
      envelopeOfEcos([
        {
          to: "5519999999999",
          id: "wamid.ECO3",
          timestamp: "1790000000",
          type: "contacts",
          contacts: [{ name: { formatted_name: "Ana Souza" }, phones: [{ phone: "+55 11 98888-7777" }] }],
        },
      ]) as never,
    );
    expect(e).toMatchObject({
      kind: "outbound_echo",
      type: "contact",
      text: "Ana Souza",
      sharedContact: { name: "Ana Souza" },
      media: null,
    });
  });

  it("`revoke`, `edit` and echo without recipient are left out", () => {
    const events = parseMetaWebhook(
      envelopeOfEcos([
        { to: "5519999999999", id: "wamid.R", timestamp: "1", type: "revoke", revoke: {} },
        { to: "5519999999999", id: "wamid.E", timestamp: "1", type: "edit", edit: {} },
        { id: "wamid.SEM_TO", timestamp: "1", type: "text", text: { body: "x" } },
      ]) as never,
    );
    expect(events).toEqual([]);
  });
});

describe("echo intake", () => {
  it("records as human output outside the CRM, in the customer conversation, and pauses the AI", async () => {
    const r = await ingestMetaEcho(adminFalse(), ECHO_TEXT, { organizationId: "org-1" });

    expect(r).toEqual({ status: "ingested", messageId: "message-1", conversationId: "conversation-1" });
    expect(state.insert).toMatchObject({
      organization_id: "org-1",
      channel_session_id: "session-1",
      contact_id: "contact-1",
      conversation_id: "conversation-1",
      direction: "outbound",
      status: "sent",
      sent_via: "external_device",
      type: "text",
      body: "Já te respondo pelo celular",
      external_id: "wamid.ECO1",
      metadata: { from_business_app: true },
    });

    const contact = state.rpcs.find((c) => c.name === "fn_upsert_wa_contact");
    expect(contact?.args).toMatchObject({ p_chat_id: "5519999999999", p_notify: null });
    expect(state.marcacoes).toEqual([
      expect.objectContaining({ conversationId: "conversation-1", direction: "outbound" }),
    ]);
    expect(state.pausas).toEqual([
      {
        organizationId: "org-1",
        conversationId: "conversation-1",
        canal: "meta",

        avisar: expect.any(Function),
      },
    ]);
    expect(state.auditorias).toEqual([
      expect.objectContaining({ action: "message.sent", organizationId: "org-1" }),
    ]);
  });

  it("re-delivery (23505) comes out as a duplicate and DOES NOT pause the AI again", async () => {
    state.erroInsert = { code: "23505", message: "duplicate key" };

    const r = await ingestMetaEcho(adminFalse(), ECHO_TEXT, { organizationId: "org-1" });

    expect(r).toEqual({ status: "duplicate" });
    expect(state.pausas).toEqual([]);
    expect(state.marcacoes).toEqual([]);
  });

  it("echo card writes `contact` with the name in the body and the card in the metadata", async () => {
    const card = { name: "Ana Souza", phone_number: "+55 11 98888-7777" };
    await ingestMetaEcho(
      adminFalse(),
      { ...ECHO_TEXT, type: "contact", text: "Ana Souza", sharedContact: card },
      { organizationId: "org-1" },
    );
    expect(state.insert).toMatchObject({
      type: "contact",
      body: "Ana Souza",
      metadata: { from_business_app: true, shared_contact: card },
    });
    expect(state.pausas).toHaveLength(1);
  });

  it("echo media asks for the persistence of bytes, as in received", async () => {
    await ingestMetaEcho(
      adminFalse(),
      { ...ECHO_TEXT, type: "image", text: null, media: { id: "media-9", url: null, mime: "image/jpeg", voice: false } },
      { organizationId: "org-1" },
    );
    expect(state.insert).toMatchObject({ media_url: "meta-media:media-9", media_mime: "image/jpeg" });
    expect(state.rpcs).toContainEqual(
      expect.objectContaining({
        name: "emit_event",
        args: expect.objectContaining({ p_event_type: "media.persist_requested", p_entity_id: "message-1" }),
      }),
    );
  });
});

describe("official webhook route delivers echo to ingestion", () => {
  it("well-signed echo: 200, and the outcome appears as `eco:*`", async () => {
    vi.resetModules();
    const secret = "app-secret-de-teste";
    vi.stubEnv("META_APP_SECRET", secret);
    const ecosIngeridos: unknown[] = [];

    vi.doMock("@/lib/channels/meta/session", () => ({
      metaSessionByWebhookToken: async () => ({ id: "sess-1", organizationId: "org-1", wabaId: "waba-1" }),
    }));
    vi.doMock("@/lib/channels/meta/app", () => ({
      appDaMeta: async () => ({ appSecret: secret, verifyToken: null }),
    }));
    vi.doMock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
    vi.doMock("@/lib/channels/meta/ingest", () => ({
      ingestMetaInbound: async () => ({ status: "ingested" }),
      ingestMetaEcho: async (_a: unknown, e: unknown) => {
        ecosIngeridos.push(e);
        return { status: "ingested" };
      },
    }));

    const { POST } = await import("@/app/api/v1/webhooks/meta/[token]/route");
    const raw = JSON.stringify(
      envelopeOfEcos([
        { to: "5519999999999", id: "wamid.ECO1", timestamp: "1790000000", type: "text", text: { body: "oi" } },
      ]),
    );
    const response = await POST(
      {
        text: async () => raw,
        headers: new Headers({
          "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(raw, "utf8").digest("hex")}`,
        }),
      } as never,
      { params: Promise.resolve({ token: "t" }) } as never,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: 1, outcomes: ["eco:ingested"] });
    expect(ecosIngeridos).toHaveLength(1);
    vi.unstubAllEnvs();
  });
});
