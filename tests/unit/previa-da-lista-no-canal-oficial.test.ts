import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  insert: null as Record<string, unknown> | null,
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
vi.mock("@/lib/channels/pos-entrada", () => ({
  aplicarEfeitosPosEntrada: async () => undefined,
}));
vi.mock("@/lib/audit", () => ({
  audit: async (entry: Record<string, unknown>) => {
    state.auditorias.push(entry);
  },
}));

import { ingestMetaEcho, ingestMetaInbound } from "@/lib/channels/meta/ingest";
import type {
  InboundMessageEvent,
  OutboundEchoEvent,
} from "@/lib/channels/meta/webhook";
import { previaDaMensagem, ROTULO_DO_TIPO } from "@/lib/messaging/previa-da-mensagem";


const TYPES = ["image", "audio", "document", "video", "sticker"] as const;

const previewThatRouteReconstroi = (body: string | null | undefined, type: string) =>
  previaDaMensagem(body, type);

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
      return {
        insert: (payload: Record<string, unknown>) => {
          state.insert = payload;
          return { select: () => terminal };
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

function eventReceived(type: string, text: string | null): InboundMessageEvent {
  return {
    kind: "inbound_message",
    wabaId: "waba-1",
    phoneNumberId: "phone-1",
    externalId: `wamid.IN.${type}`,
    from: "5519999999999",
    profileName: "Client",
    sentAt: new Date("2026-09-15T12:00:00.000Z"),
    type: type,
    text,
    media: { id: "media-1", url: null, mime: "application/octet-stream", voice: false },
  };
}

function eventEcho(type: string, text: string | null): OutboundEchoEvent {
  return {
    kind: "outbound_echo",
    wabaId: "waba-1",
    phoneNumberId: "phone-1",
    externalId: `wamid.OUT.${type}`,
    to: "5519999999999",
    sentAt: new Date("2026-09-15T12:00:00.000Z"),
    type: type,
    text,
    media: { id: "media-9", url: null, mime: "application/octet-stream", voice: false },
  };
}

function lastMarking(): Record<string, unknown> {
  return state.marcacoes[state.marcacoes.length - 1]!;
}

beforeEach(() => {
  state.insert = null;
  state.rpcs = [];
  state.marcacoes = [];
  state.pausas = [];
  state.auditorias = [];
});

describe("official channel — media received by the same ruler as other channels (#2960)", () => {
  it.each(TYPES)("%s WITH subtitles: the preview is the subtitles, as on any channel", async (type) => {
    const legenda = `segue o ${type}`;
    await ingestMetaInbound(adminFalse(), eventReceived(type, legenda), { organizationId: "org-1" });

    const { preview } = lastMarking();
    expect(preview).toBe(legenda);
    expect(preview).toBe(previaDaMensagem(legenda, type));

    expect(preview).not.toMatch(/📷|🎵|🎤|🎬|📎|👤/);
  });

  it.each(TYPES)("%s WITHOUT caption: the type label, and hide/delete start to recognize", async (type) => {
    await ingestMetaInbound(adminFalse(), eventReceived(type, null), { organizationId: "org-1" });

    const { preview } = lastMarking();
    expect(preview).toBe(ROTULO_DO_TIPO[type]);
    expect(preview).toBe(previaDaMensagem(null, type));


    expect(preview).toBe(
      previewThatRouteReconstroi(state.insert?.body as string | null, state.insert?.type as string),
    );
  });

  it("recorded caption also matches the preview reconstructed by the route (body with text)", async () => {
    const legenda = "olha essa foto";
    await ingestMetaInbound(adminFalse(), eventReceived("image", legenda), { organizationId: "org-1" });

    const { preview } = lastMarking();
    expect(preview).toBe(
      previewThatRouteReconstroi(state.insert?.body as string | null, state.insert?.type as string),
    );
  });
});

describe("official channel — company echo (WhatsApp Business app) by the same ruler (#2960)", () => {
  it.each(TYPES)("%s WITH subtitles: the preview is the subtitle", async (type) => {
    const legenda = `mando o ${type}`;
    await ingestMetaEcho(adminFalse(), eventEcho(type, legenda), { organizationId: "org-1" });

    const { preview } = lastMarking();
    expect(preview).toBe(legenda);
    expect(preview).toBe(previaDaMensagem(legenda, type));
    expect(preview).not.toMatch(/📷|🎵|🎤|🎬|📎|👤/);
  });

  it.each(TYPES)("%s NO legend: the type label and route equality close", async (type) => {
    await ingestMetaEcho(adminFalse(), eventEcho(type, null), { organizationId: "org-1" });

    const { preview } = lastMarking();
    expect(preview).toBe(ROTULO_DO_TIPO[type]);
    expect(preview).toBe(previaDaMensagem(null, type));
    expect(preview).toBe(
      previewThatRouteReconstroi(state.insert?.body as string | null, state.insert?.type as string),
    );
  });
});

describe("official channel — text follows the same rule (ceiling 280, not 120)", () => {
  it("long text is cropped at 280, like on other channels", async () => {
    const long = "x".repeat(400);
    await ingestMetaInbound(adminFalse(), { ...eventReceived("text", long), media: null }, {
      organizationId: "org-1",
    });

    const { preview } = lastMarking();
    expect(preview).toBe("x".repeat(280));
    expect(preview).toBe(previaDaMensagem(long, "text"));
  });
});
