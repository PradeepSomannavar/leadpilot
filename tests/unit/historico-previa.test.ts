import { describe, expect, it, vi } from "vitest";


vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));


const records = vi.hoisted(() => ({ comFicha: new Set<string>(["5511900000001"]) }));
vi.mock("@/lib/channels/historico/fichas-do-crm", async (orig) => ({
  ...(await orig<typeof import("@/lib/channels/historico/fichas-do-crm")>()),
  fichaDoCrmParaOChat: async (admin: unknown, args: { telefones: string[] }) =>
    args.telefones.some((t) => records.comFicha.has(t)) ? { contactId: "ct-1" } : null,
}));

import { calcularPrevia, TETO_DE_CHAMADAS_DA_PREVIA } from "@/lib/channels/historico/previa";

const NOW = Date.UTC(2026, 9, 20, 12, 0, 0);
const DAY = 86_400;
const since90 = Math.floor(NOW / 1000) - 90 * DAY;
const ADMIN = {} as never;
const ORG = "org-1";

function channelOfLie(chats: Array<{ id: string; ts: number | null }>, msgs: Record<string, Array<Record<string, unknown>>>) {
  const calls: string[] = [];
  return {
    chamadas: calls,
    paginaDeConversas: vi.fn(async (s: string, o: { limit: number; offset: number }) => {
      calls.push(`chats@${o.offset}`);
      const slice = chats.slice(o.offset, o.offset + o.limit);
      return {
        conversas: slice
          .map((c, i) => ({ chatId: c.id, ultimaEm: c.ts, posicao: o.offset + i }))
          .filter((c) => !c.chatId.endsWith("@g.us")),
        lidas: slice.length,
      };
    }),
    paginaDeMensagens: vi.fn(async (s: string, chatId: string, o: { limit: number; offset: number; desde: number }) => {
      calls.push(`msgs:${chatId}@${o.offset}`);
      const all = (msgs[chatId] ?? []).filter((m) => (m.timestamp as number) >= o.desde);
      const slice = all.slice(o.offset, o.offset + o.limit);
      return { mensagens: slice as never[], lidas: slice.length };
    }),
  };
}

const m = (id: string, extra: Record<string, unknown> = {}) => ({ id, timestamp: since90 + 100, from: "5511999990000@c.us", body: "oi", ...extra });

describe("history import preview (#999)", () => {
  it("counts conversations in the window (or without date), messages, audios and images; group and old talk stay out", async () => {
    const channel = channelOfLie(
      [
        { id: "a@c.us", ts: since90 + 10 },
        { id: "b@c.us", ts: null },
        { id: "velha@c.us", ts: since90 - 10 },
        { id: "grupo@g.us", ts: since90 + 10 },
      ],
      {
        "a@c.us": [
          m("1"),
          m("2", { hasMedia: true, media: { mimetype: "audio/ogg" }, type: "ptt", _data: { type: "ptt" } }),
          m("3", { hasMedia: true, media: { mimetype: "image/jpeg" }, type: "image", _data: { type: "image" } }),
        ],
        "b@c.us": [m("4")],
        "velha@c.us": [m("5")],
      },
    );
    const p = await calcularPrevia(ADMIN, ORG, "todos", "sessao", 90, { canal: channel, agora: NOW });
    expect(p).toEqual({
      conversas: 2,
      mensagens: 4,
      audios: 1,
      imagens: 1,
      desde: new Date(since90 * 1000).toISOString(),
      parcial: false,
    });
    expect(channel.chamadas.some((c) => c.startsWith("msgs:velha"))).toBe(false);
  });

  it("stops at the call ceiling and returns what counted as partial: true", async () => {
    const chats = Array.from({ length: 30 }, (_, i) => ({ id: `${i}@c.us`, ts: since90 + 10 }));
    const msgs = Object.fromEntries(chats.map((c) => [c.id, [m(`${c.id}-1`)]]));
    const channel = channelOfLie(chats, msgs);
    const p = await calcularPrevia(ADMIN, ORG, "todos", "sessao", 90, { canal: channel, agora: NOW, tetoDeChamadas: 10 });
    expect(channel.chamadas.length).toBe(10);
    expect(p.parcial).toBe(true);
    expect(p.conversas).toBe(30);
    expect(p.mensagens).toBeGreaterThan(0);
    expect(p.mensagens).toBeLessThan(30);
  });

  it("ceiling ending DURING the conversation list returns the conversations already counted", async () => {

    const chats = Array.from({ length: 120 }, (_, i) => ({ id: `${i}@c.us`, ts: since90 + 10 }));
    const channel = channelOfLie(chats, {});
    const p = await calcularPrevia(ADMIN, ORG, "todos", "sessao", 90, { canal: channel, agora: NOW, tetoDeChamadas: 2 });
    expect(channel.chamadas).toEqual(["chats@0", "chats@50"]);
    expect(p.parcial).toBe(true);
    expect(p.conversas).toBe(100);
    expect(p.mensagens).toBe(0);
  });

  it("so_crm scope: 3 chats, 1 with a live record, only counts what the round would matter", async () => {
    const channel = channelOfLie(
      [
        { id: "5511900000001@c.us", ts: since90 + 10 },
        { id: "5511900000002@c.us", ts: since90 + 10 },
        { id: "5511900000003@c.us", ts: since90 + 10 },
      ],
      {
        "5511900000001@c.us": [m("1"), m("2")],
        "5511900000002@c.us": [m("3"), m("4"), m("5")],
        "5511900000003@c.us": [m("6")],
      },
    );
    const p = await calcularPrevia(ADMIN, ORG, "so_crm", "sessao", 90, { canal: channel, agora: NOW });
    expect(p).toMatchObject({ conversas: 1, mensagens: 2, parcial: false });

  });

  it("the default ceiling is 100 calls", () => {
    expect(TETO_DE_CHAMADAS_DA_PREVIA).toBe(100);
  });
});
