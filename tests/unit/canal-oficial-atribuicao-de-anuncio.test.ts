import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ingestMetaInbound } from "@/lib/channels/meta/ingest";
import {
  parseMetaWebhook,
  type InboundMessageEvent,
  type MetaWebhookEnvelope,
} from "@/lib/channels/meta/webhook";

const REFERRAL_OF_AD = {
  source_url: "https://fb.me/anuncio123",
  source_id: "120210000000000",
  source_type: "ad",
  headline: "Agende sua consulta",
  body: "Clique e fale com a gente",
  ctwa_clid: "ARAkLkA8rmlFeiCktEJQ",
};

function envelope(message: Record<string, unknown>): MetaWebhookEnvelope {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba-1",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "15550000000", phone_number_id: "phone-1" },
              contacts: [{ profile: { name: "Client" }, wa_id: "5519999999999" }],
              messages: [
                {
                  from: "5519999999999",
                  id: "wamid.ANUNCIO",
                  timestamp: "1785342028",
                  type: "text",
                  text: { body: "Olá! Quero saber mais." },
                  ...message,
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

const inbound = (env: MetaWebhookEnvelope) =>
  parseMetaWebhook(env).filter((e): e is InboundMessageEvent => e.kind === "inbound_message");

describe("official webhook parser — referral goes through", () => {
  it("ad click message carries the raw referral", () => {
    const [e] = inbound(envelope({ referral: REFERRAL_OF_AD }));
    expect(e!.referral).toEqual(REFERRAL_OF_AD);
  });

  it("common message leaves with null referral", () => {
    const [e] = inbound(envelope({}));
    expect(e!.referral).toBeNull();
  });
});

const state = vi.hoisted(() => ({
  ordem: [] as string[],
  rpcs: [] as Array<{ name: string; args: Record<string, unknown> }>,
}));

vi.mock("@/lib/channels/contato-por-telefone", () => ({
  encontrarContatoPorTelefone: async () => null,
}));

vi.mock("@/lib/channels/pos-entrada", () => ({
  aplicarEfeitosPosEntrada: async () => {
    state.ordem.push("pos_entrada");
  },
}));

function adminFalse(): SupabaseClient {
  const from = (table: string) => {
    if (table === "channel_sessions") {
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        is: () => chain,
        maybeSingle: async () => ({
          data: { id: "session-1", organization_id: "org-1" },
          error: null,
        }),
      };
      return chain;
    }
    if (table === "messages") {
      const terminal = {
        maybeSingle: async () => ({ data: { id: "message-1" }, error: null }),
      };
      return { insert: () => ({ select: () => terminal }) };
    }
    throw new Error(`tabela inesperada: ${table}`);
  };

  const rpc = async (name: string, args: Record<string, unknown>) => {
    state.rpcs.push({ name, args });
    state.ordem.push(name);
    if (name === "fn_upsert_wa_contact") return { data: "contact-1", error: null };
    if (name === "fn_upsert_wa_conversation") return { data: "conversation-1", error: null };
    return { data: null, error: null };
  };

  return { from, rpc } as unknown as SupabaseClient;
}

function event(referral: unknown): InboundMessageEvent {
  return {
    kind: "inbound_message",
    wabaId: "waba-1",
    phoneNumberId: "phone-1",
    externalId: "wamid.ANUNCIO",
    from: "5519999999999",
    profileName: "Client",
    sentAt: new Date("2026-09-15T12:00:00.000Z"),
    type: "text",
    text: "Olá! Quero saber mais.",
    media: null,
    referral,
  };
}

const estampas = () => state.rpcs.filter((r) => r.name === "fn_estampar_atribuicao_de_anuncio");

beforeEach(() => {
  state.ordem = [];
  state.rpcs = [];
});

describe("official ingestion — in-contact ad attribution", () => {
  it("click on ad prints the contact as meta_ads, with the click", async () => {
    const r = await ingestMetaInbound(adminFalse(), event(REFERRAL_OF_AD), {
      organizationId: "org-1",
    });

    expect(r.status).toBe("ingested");
    expect(estampas()).toHaveLength(1);
    expect(estampas()[0]!.args).toMatchObject({
      p_contact: "contact-1",
      p_platform: "meta_ads",
      p_metadata: {
        ad_platform: "meta_ads",
        ad_source_id: "ARAkLkA8rmlFeiCktEJQ",


        ad_id: "120210000000000",
        ad_title: "Agende sua consulta",
        ad_source_url: "https://fb.me/anuncio123",
      },
    });
  });

  it("the assignment reaches the contact BEFORE the lead is born", async () => {
    await ingestMetaInbound(adminFalse(), event(REFERRAL_OF_AD), {
      organizationId: "org-1",
    });

    const estampa = state.ordem.indexOf("fn_estampar_atribuicao_de_anuncio");
    expect(estampa).toBeGreaterThan(state.ordem.indexOf("fn_upsert_wa_contact"));
    expect(estampa).toBeLessThan(state.ordem.indexOf("pos_entrada"));
  });

  it("message without referral prints nothing", async () => {
    await ingestMetaInbound(adminFalse(), event(null), { organizationId: "org-1" });
    expect(estampas()).toHaveLength(0);
  });

  it("shared organic post is not an ad", async () => {
    await ingestMetaInbound(
      adminFalse(),
      event({ ...REFERRAL_OF_AD, source_type: "post" }),
      { organizationId: "org-1" },
    );
    expect(estampas()).toHaveLength(0);
  });
});
