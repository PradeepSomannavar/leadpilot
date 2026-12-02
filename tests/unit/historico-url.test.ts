import { createClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";


vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

const TEL = "5511900000001@s.whatsapp.net";
const now = Math.floor(Date.now() / 1000);
const ID_LONG = (n: number) => `3A${String(n).padStart(4, "0")}${"F".repeat(34)}`;

const channel = vi.hoisted(() => ({ mensagens: [] as Array<Record<string, unknown>> }));
vi.mock("@/lib/waha/client", () => ({
  getWahaClient: () => ({
    async paginaDeConversas(s: string, opts: { offset: number }) {
      if (opts.offset > 0) return { conversas: [], lidas: 0 };
      return { conversas: [{ chatId: TEL, ultimaEm: now - 60, posicao: 0 }], lidas: 1 };
    },
    async paginaDeMensagens(s: string, cLocal: string, opts: { offset: number; limit: number }) {
      const slice = channel.mensagens.slice(opts.offset, opts.offset + opts.limit);
      return { mensagens: slice, lidas: slice.length };
    },
    async baixarMidiaDaMensagem() {
      return { url: null, erro: false };
    },
  }),
}));

import { candidatosDeExternalId } from "@/lib/channels/historico/mapear";
import { rodarUmaRodada } from "@/lib/channels/historico/rodada";
import type { WahaPayload } from "@/lib/waha/ingest";


const LIMIT_OF_URL = 6 * 1024;

const urls: string[] = [];

function answer(body: unknown, req: Request | RequestInit | undefined, status = 200) {
  const headers = new Headers((req as RequestInit | undefined)?.headers);
  const object = headers.get("accept")?.includes("vnd.pgrst.object") ?? false;
  const data = object && Array.isArray(body) ? (body[0] ?? null) : body;
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}

const fetchFalse = async (entry: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = typeof entry === "string" ? entry : entry instanceof URL ? entry.href : entry.url;
  urls.push(url);
  const metodo = (init?.method ?? "GET").toUpperCase();
  const { pathname } = new URL(url);
  if (pathname.endsWith("/importacoes_de_historico")) {
    if (metodo === "GET") {
      return answer(
        [{ id: "imp-1", organization_id: "org-1", channel_session_id: "sess-1", status: "rodando", dias: 30, cursor: {} }],
        init,
      );
    }
    return answer([{ id: "imp-1" }], init);
  }
  if (pathname.endsWith("/channel_sessions")) return answer([{ waha_session_name: "nome" }], init);
  if (pathname.endsWith("/rpc/fn_titular_apagado_a_pedido")) return answer(false, init);
  if (pathname.endsWith("/rpc/fn_upsert_wa_contact")) return answer("ct-1", init);
  if (pathname.endsWith("/rpc/fn_upsert_wa_conversation_importada")) return answer("cv-1", init);
  if (pathname.endsWith("/messages")) return metodo === "GET" ? answer([], init) : answer(null, init, 201);
  return answer({ message: `inesperado: ${metodo} ${pathname}` }, init, 500);
};

beforeEach(() => {
  urls.length = 0;
  channel.mensagens = Array.from({ length: 100 }, (_, i) => ({
    id: `false_${TEL}_${ID_LONG(i)}`,
    from: TEL,
    fromMe: false,
    type: "image",
    hasMedia: true,
    media: { url: null, mimetype: "image/jpeg", filename: null },
    timestamp: now - 3600 + i,
    _data: { message: { imageMessage: { mimetype: "image/jpeg" } } },
  }));
});

describe("round: deduplication fits gateway URL", () => {
  it("100 @s.whatsapp.net messages with long id: all URLs below 6 KB and all candidates consulted", async () => {
    const admin = createClient("http://kong:8000", "chave-de-servico", {
      global: { fetch: fetchFalse },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const r = await rodarUmaRodada(admin, "imp-1", { conversas: 10, mensagens: 1000, chamadas: 100 });
    expect(r.status).toBe("concluida");

    const queries = urls.filter((u) => new URL(u).pathname.endsWith("/messages") && u.includes("external_id=in."));

    expect(queries.length).toBeGreaterThanOrEqual(2);
    const maior = Math.max(...urls.map((u) => Buffer.byteLength(u)));
    expect(maior).toBeLessThan(LIMIT_OF_URL);


    const consulted = new Set<string>();
    for (const u of queries) {
      const value = new URL(u).searchParams.get("external_id") ?? "";
      for (const c of value.replace(/^in\.\(/, "").replace(/\)$/, "").split(",")) consulted.add(c.replace(/^"|"$/g, ""));
    }
    const expected = channel.mensagens.flatMap((p) => candidatosDeExternalId(p as WahaPayload));
    expect(expected.length).toBe(300);
    for (const c of expected) expect(consulted.has(c)).toBe(true);
  });
});
