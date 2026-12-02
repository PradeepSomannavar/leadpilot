import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));


vi.mock("@/lib/channels/pos-entrada", () => ({ aplicarEfeitosPosEntrada: vi.fn() }));

import { ingestMetaInbound } from "@/lib/channels/meta/ingest";
import type { InboundMessageEvent } from "@/lib/channels/meta/webhook";
import { ingestZernioInbound } from "@/lib/channels/zernio/ingest";
import { dispatchWahaEvent, type WahaEnvelope } from "@/lib/waha/ingest";



const AD_B = {
  source_id: "120200000000000002",
  source_type: "ad",
  source_url: "https://fb.me/protetor-solar",
  headline: "Protetor solar para carro",
  body: "Proteja o painel do sol. Frete grátis.",
  thumbnail_url: "https://scontent.example.fbcdn.net/protetor-solar.jpg",
  media_type: "image",
  ctwa_clid: "ARAk_clique_B",
};

const TEXT_GENERIC = "Qual é o preço e vocês entregam?";



function adminTolerante() {
  const insertsOfMessage: Array<Record<string, unknown>> = [];
  const rpcs: Array<{ fn: string; args: Record<string, unknown> }> = [];

  const chain = (op: string): unknown => {
    const proxy: unknown = new Proxy(function () {}, {
      get(target, prop) {
        if (prop === "then") {
          return (ok: (v: unknown) => unknown) => ok({ data: [], error: null });
        }
        if (prop === "maybeSingle" || prop === "single") {
          return async () => ({ data: op === "insert" ? { id: "mensagem-1" } : null, error: null });
        }
        return () => proxy;
      },
    });
    return proxy;
  };

  const admin = {
    from: (table: string) => ({
      select: () => chain("select"),
      insert: (row: Record<string, unknown>) => {
        if (table === "messages") insertsOfMessage.push(row);
        return chain("insert");
      },
      update: () => chain("update"),
      upsert: () => chain("upsert"),
      delete: () => chain("delete"),
    }),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcs.push({ fn, args });
      if (fn === "fn_upsert_wa_contact") return { data: "contato-1", error: null };
      if (fn === "fn_upsert_wa_conversation") return { data: "conversa-1", error: null };
      return { data: null, error: null };
    },
  };
  return { admin, insertsDeMensagem: insertsOfMessage, rpcs };
}

const metadataRecorded = (inserts: Array<Record<string, unknown>>) =>
  (inserts[0]?.metadata ?? null) as Record<string, unknown> | null;

const AD_B_IN_MESSAGE = {
  titulo: "Protetor solar para carro",
  texto: "Proteja o painel do sol. Frete grátis.",
  ad_id: "120200000000000002",

  url: "https://fb.me/protetor-solar",
  miniatura: "https://scontent.example.fbcdn.net/protetor-solar.jpg",
};

describe("ingestion — the one-click message saves YOUR ad", () => {
  beforeEach(() => vi.clearAllMocks());

  describe("intermediated channel (the official store number)", () => {


    const event = (referral: unknown, extra: Record<string, unknown> = {}) => ({
      id: "evt_1",
      event: "message.received",
      account: { id: "acc_1" },
      ...(referral ? { metadata: { referral } } : {}),
      message: {
        id: "m_1",
        conversationId: "thread-1",
        platform: "whatsapp",
        platformMessageId: "wamid.CLIQUE_B",
        direction: "incoming",
        text: TEXT_GENERIC,
        attachments: [],
        sender: { phoneNumber: "+5511999990000", name: "Cliente de Teste" },
        sentAt: "2026-09-29T15:00:00.000Z",
        ...extra,
      },
    });
    const ENTRY = { organizationId: "org-1", channelSessionId: "sessao-1" };

    it("click on ad: `metadata.anuncio` with title, text and id — without the click or raw", async () => {
      const { admin, insertsDeMensagem: insertsOfMessage } = adminTolerante();
      const r = await ingestZernioInbound(admin as never, { ...ENTRY, payload: event(AD_B) });

      expect(r.status).toBe("ingested");
      const metadata = metadataRecorded(insertsOfMessage);
      expect(metadata?.anuncio).toEqual(AD_B_IN_MESSAGE);
      const { meta_ctwa_message_v1: ancora, ...rest } = metadata ?? {};
      expect(ancora).toEqual({ platform: "meta_ads", source_type: "ad", ctwa_clid: "ARAk_clique_B" });
      expect(JSON.stringify(rest)).not.toContain("ARAk_clique_B");
      expect(JSON.stringify(metadata)).not.toContain("media_type");
    });

    it("the first touch of contact continues to be stamped as before", async () => {
      const { admin, rpcs } = adminTolerante();
      await ingestZernioInbound(admin as never, { ...ENTRY, payload: event(AD_B) });

      const estampas = rpcs.filter((c) => c.fn === "fn_estampar_atribuicao_de_anuncio");
      expect(estampas).toHaveLength(1);
      expect(estampas[0]!.args).toMatchObject({ p_contact: "contato-1", p_platform: "meta_ads" });
    });

    it("message without advertisement: the key does not even appear", async () => {
      const { admin, insertsDeMensagem: insertsOfMessage } = adminTolerante();
      await ingestZernioInbound(admin as never, { ...ENTRY, payload: event(null) });
      expect("anuncio" in (metadataRecorded(insertsOfMessage) ?? {})).toBe(false);
    });

    it("shared organic post is not an ad — it does not become `metadata.anuncio`", async () => {
      const { admin, insertsDeMensagem: insertsOfMessage } = adminTolerante();
      await ingestZernioInbound(admin as never, {
        ...ENTRY,
        payload: event({ ...AD_B, source_type: "post" }),
      });
      expect("anuncio" in (metadataRecorded(insertsOfMessage) ?? {})).toBe(false);
    });

    it("the ad coexists with the attachment: `provider_attachments` is still recorded", async () => {
      const { admin, insertsDeMensagem: insertsOfMessage } = adminTolerante();
      await ingestZernioInbound(admin as never, {
        ...ENTRY,
        payload: event(AD_B, {
          attachments: [{ type: "image", url: "https://provider.example/anexo" }],
        }),
      });
      const metadata = metadataRecorded(insertsOfMessage);
      expect(metadata?.provider_attachments).toBeDefined();
      expect(metadata?.anuncio).toEqual(AD_B_IN_MESSAGE);
    });
  });

  describe("direct official channel", () => {
    const event = (referral: unknown): InboundMessageEvent => ({
      kind: "inbound_message",
      wabaId: "waba-1",
      phoneNumberId: "phone-1",
      externalId: "wamid.CLIQUE_B",
      from: "5511999990000",
      profileName: "Cliente de Teste",
      sentAt: new Date("2026-09-29T15:00:00.000Z"),
      type: "text",
      text: TEXT_GENERIC,
      media: null,
      referral,
    });

    it("click on ad: `metadata.anuncio` recorded in INSERT", async () => {
      const { admin, insertsDeMensagem: insertsOfMessage } = adminTolerante();
      const r = await ingestMetaInbound(admin as never, event(AD_B), {
        organizationId: "org-1",
        channelSessionId: "sessao-1",
      });
      expect(r.status).toBe("ingested");
      expect(metadataRecorded(insertsOfMessage)?.anuncio).toEqual(AD_B_IN_MESSAGE);
    });

    it("no ad: the key doesn't even appear", async () => {
      const { admin, insertsDeMensagem: insertsOfMessage } = adminTolerante();
      await ingestMetaInbound(admin as never, event(null), {
        organizationId: "org-1",
        channelSessionId: "sessao-1",
      });
      expect("anuncio" in (metadataRecorded(insertsOfMessage) ?? {})).toBe(false);
    });
  });

  describe("channel by QR", () => {
    const envelope = (externalAdReply: Record<string, unknown> | null): WahaEnvelope => ({
      event: "message",
      session: "default",
      payload: {
        id: "false_5511999990000@c.us_CLIQUE_B",
        from: "5511999990000@c.us",
        fromMe: false,
        body: TEXT_GENERIC,
        timestamp: 1_790_000_000,
        _data: {
          message: {
            extendedTextMessage: {
              text: TEXT_GENERIC,
              contextInfo: externalAdReply ? { externalAdReply } : {},
            },
          },
        },
      },
    });
    const SESSION = { id: "sessao-1", organization_id: "org-1" };

    it("click on ad: `metadata.anuncio` engraved next to the raw type", async () => {
      const { admin, insertsDeMensagem: insertsOfMessage } = adminTolerante();
      await dispatchWahaEvent(
        admin as never,
        SESSION as never,
        envelope({
          title: "Protetor solar para carro",
          body: "Proteja o painel do sol. Frete grátis.",
          sourceId: "120200000000000002",
          sourceUrl: "https://fb.me/protetor-solar",
          thumbnailUrl: "https://scontent.example.fbcdn.net/protetor-solar.jpg",
          ctwaClid: "ARAk_clique_B",
          sourceType: "ad",
        }),
        "req-1",
      );
      const metadata = metadataRecorded(insertsOfMessage);
      expect(metadata?.anuncio).toEqual(AD_B_IN_MESSAGE);
      expect("raw_type" in (metadata ?? {})).toBe(true);
    });

    it("no ad: the key doesn't even appear", async () => {
      const { admin, insertsDeMensagem: insertsOfMessage } = adminTolerante();
      await dispatchWahaEvent(admin as never, SESSION as never, envelope(null), "req-1");
      expect(insertsOfMessage).toHaveLength(1);
      expect("anuncio" in (metadataRecorded(insertsOfMessage) ?? {})).toBe(false);
    });
  });
});
