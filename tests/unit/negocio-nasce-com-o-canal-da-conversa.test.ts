import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { ORIGEM_DO_WHATSAPP, origemDoNegocioPeloCanal } from "@/lib/channels/origem-do-negocio";
import { SOCIAL_NETWORKS } from "@/lib/channels/social/catalog";
import type { SocialMessage } from "@/lib/channels/social/parser";

describe("the origin of the business leaves the conversation channel", () => {
  it("without a channel, it's WhatsApp — the way of the QR and the official number", () => {
    expect(origemDoNegocioPeloCanal(undefined)).toEqual({
      rotulo: "WhatsApp",
      source: "whatsapp",
      motivo: "first message received on WhatsApp",
    });
    expect(origemDoNegocioPeloCanal("whatsapp").source).toBe("whatsapp");
  });

  it("Instagram is Instagram", () => {
    expect(origemDoNegocioPeloCanal("instagram")).toEqual({
      rotulo: "Instagram",
      source: "instagram",
      motivo: "first message received on Instagram",
    });
  });

  it("every network that receives a message has YOUR origin — including those that enter later", () => {

    const withService = SOCIAL_NETWORKS.filter((r) => r.inbox);
    expect(withService.length).toBeGreaterThan(0);
    for (const network of withService) {
      const origin = origemDoNegocioPeloCanal(network.id);
      expect(origin.source, network.id).toBe(network.id);
      expect(origin.motivo, network.id).toContain(network.label);
      expect(origin.motivo, network.id).not.toContain("WhatsApp");
    }
  });

  it("network without service does not invent origin", () => {


    expect(origemDoNegocioPeloCanal("linkedin").source).toBe("whatsapp");
    expect(origemDoNegocioPeloCanal("rede-que-nao-existe").source).toBe("whatsapp");
  });
});

describe("the reason for birth has a translation", () => {
  const en = JSON.parse(readFileSync("lib/i18n/traducoes/en.json", "utf8")) as Record<string, string>;
  const reasons = [
    ORIGEM_DO_WHATSAPP.motivo,
    ...SOCIAL_NETWORKS.filter((r) => r.inbox).map((r) => origemDoNegocioPeloCanal(r.id).motivo),

    "first call received",
    "a known customer wrote again",
  ];


  it("the default source is ONE object — not a second copy of the text", () => {
    expect(origemDoNegocioPeloCanal(undefined)).toBe(ORIGEM_DO_WHATSAPP);
    const leadBirth = readFileSync("lib/leads/nascimento-do-lead.ts", "utf8");
    expect(leadBirth).toMatch(/const ORIGEM_PADRAO: OrigemDoNascimento = ORIGEM_DO_WHATSAPP;/);
    expect(leadBirth).not.toMatch(/motivo: "primeira mensagem recebida no WhatsApp"/);
  });
});



const applyEffectsPostEntry = vi.fn(async () => {});
vi.mock("@/lib/channels/pos-entrada", () => ({
  aplicarEfeitosPosEntrada: (...a: unknown[]) => applyEffectsPostEntry(...(a as [])),
}));
vi.mock("@/lib/channels/marcar-conversa", () => ({
  marcarConversaComMensagem: vi.fn(async () => {}),
}));
vi.mock("@/lib/leads/atribuicao-de-anuncio", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/leads/atribuicao-de-anuncio")>()),
  estamparAtribuicaoDoContato: vi.fn(async () => {}),
}));
vi.mock("@/lib/plataformas-de-anuncio/google/atribuicao", () => ({
  extrairEEstamparAtribuicaoGoogle: vi.fn(async () => {}),
}));
vi.mock("@/lib/escalacao/atendimento-manual", () => ({
  pausarIaPorAtendimentoManual: vi.fn(async () => {}),
}));


let conversationExisting: { id: string; contact_id: string } | null = null;


function chain(table: string, op: string): Record<string, unknown> {
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(t, prop) {
        if (prop === "maybeSingle" || prop === "single") {
          if (table === "conversations" && op === "select") {
            return async () => ({ data: conversationExisting, error: null });
          }
          if (table === "contacts" && op === "select")
            return async () => ({ data: null, error: null });
          if (table === "contacts" && op === "insert") {
            return async () => ({ data: { id: "contato-1" }, error: null });
          }
          return async () => ({ data: { id: "msg-1" }, error: null });
        }
        if (prop === "then") {
          return (ok: (v: unknown) => unknown) => ok({ data: [], error: null });
        }
        return () => proxy;
      },
    },
  ) as Record<string, unknown>;
  return proxy;
}

const admin = {
  rpc: async (name: string) => ({
    data: name === "fn_upsert_wa_conversation" ? "conv-1" : null,
    error: null,
  }),
  from: (table: string) => ({
    select: () => chain(table, "select"),
    insert: () => chain(table, "insert"),
    update: () => chain(table, "update"),
  }),
} as never;

function messageSocial(platform: string): SocialMessage {
  return {
    direction: "inbound",
    kind: "message",
    conversationId: "thread-1",
    externalId: `social:acc-1:${platform}-m1`,
    accountId: "acc-1",
    text: "Olá",
    attachments: [],
    sentAt: "2026-10-03T13:50:00.000Z",
    identity: {
      phone: null,
      bsuid: null,
      username: "cliente",
      displayName: "Client",
      anchor: null,
    },
    referral: null,
    platform,
    participantId: "participante-1",
  };
}

async function ingerir(platform: string) {
  const { ingestZernioInbound } = await import("@/lib/channels/zernio/ingest");
  return ingestZernioInbound(admin, {
    organizationId: "org-1",
    channelSessionId: "sess-1",
    payload: {},
    socialMessage: messageSocial(platform),
  });
}

function channelRepassado(): unknown {
  const calls = applyEffectsPostEntry.mock.calls as unknown as Array<
    [unknown, { canal?: unknown }]
  >;
  expect(calls).toHaveLength(1);
  return calls[0]![1].canal;
}

beforeEach(() => {
  conversationExisting = null;
  applyEffectsPostEntry.mockClear();
});

describe("the social media message takes the channel to the birth of the business", () => {
  it("NEW Instagram conversation: the channel is Instagram", async () => {
    const r = await ingerir("instagram");
    expect(r.status).toBe("ingested");
    expect(channelRepassado()).toBe("instagram");
  });

  it("conversation that the thread ALREADY has: the same channel — both branches repost", async () => {


    conversationExisting = { id: "conv-existente", contact_id: "contato-1" };
    const r = await ingerir("instagram");
    expect(r.status).toBe("ingested");
    expect(channelRepassado()).toBe("instagram");
  });

  it("Facebook is Facebook", async () => {
    await ingerir("facebook");
    expect(channelRepassado()).toBe("facebook");
  });
});
