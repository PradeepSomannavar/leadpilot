import { createClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ sincronizar: vi.fn(), aplicarRegua: vi.fn() }));
vi.mock("./sincronizar", () => ({ sincronizar: h.sincronizar, aplicarRegua: h.aplicarRegua }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { rodadaDaCobranca } from "./rodada";

type Row = { organization_id: string; relida_em: string | null; precisa_reler: boolean };
const never: Row = { organization_id: "nunca-lida", relida_em: null, precisa_reler: true };
const recent = (i: number): Row => ({
  organization_id: `recente-${i}`, relida_em: "2026-10-28T10:00:00Z", precisa_reler: false,
});

async function run(rows: Row[], maxRows = 1000) {
  let returned = 0;
  const admin = createClient("https://cobranca.example", "chave-sintetica", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input) => {
      const url = new URL(String(input));
      let data: Row[] = [];
      if (url.pathname.endsWith("/rpc/fn_cobranca_reconciliaveis")) {
        data = [...rows];
        if (url.searchParams.get("precisa_reler") === "eq.true") data = data.filter((l) => l.precisa_reler);
        if (url.searchParams.get("order") === "relida_em.asc.nullsfirst") {
          data.sort((a, b) => (a.relida_em === null ? -Infinity : Date.parse(a.relida_em)) -
            (b.relida_em === null ? -Infinity : Date.parse(b.relida_em)));
        }
        data = data.slice(0, Math.min(maxRows, Number(url.searchParams.get("limit") ?? maxRows)));
        returned = data.length;
      } else if (!url.pathname.endsWith("/cobranca_assinaturas") && !url.pathname.endsWith("/cobranca_planos")) {
        throw new Error(`Consulta inesperada: ${url.pathname}`);
      }
      return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
    } },
  });
  const summary = await rodadaDaCobranca(admin);
  return { resumo: summary, devolvidas: returned, sincronizadas: h.sincronizar.mock.calls.map((c) => c[1]) };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.sincronizar.mockResolvedValue({ tipo: "aplicada", acao: "nada" });
  h.aplicarRegua.mockResolvedValue("nada");
});

describe("Reconciliation before the PostgREST limit", () => {
  it("1,000 recent reads do not hide the single never-read subscription", async () => {
    const r = await run([...Array.from({ length: 1000 }, (_, i) => recent(i)), never]);
    expect(r.sincronizadas).toEqual(["nunca-lida"]);
    expect(r.resumo.relidas).toBe(1);
  });

  it("Never-read and oldest subscriptions take priority beyond the first page", async () => {
    const old = Array.from({ length: 1000 }, (_, i) => ({
      organization_id: `antiga-${i}`, precisa_reler: true,
      relida_em: new Date(Date.UTC(2026, 9, 1) - i * 60_000).toISOString(),
    }));
    const r = await run([...old, never]);
    expect(r.sincronizadas).toEqual(["nunca-lida", ...old.slice(-49).reverse().map((l) => l.organization_id)]);
    expect(r.resumo.relidas).toBe(50);
  });

  it("The 50-item limit also bounds the response before fetching the set into the application", async () => {
    const r = await run(Array.from({ length: 100 }, (_, i) => ({ ...never, organization_id: `nunca-${i}` })));
    expect(r.sincronizadas).toHaveLength(50);
    expect(r.devolvidas).toBe(50);
  });

  it("Control: a set below the limit still ignores a recent read", async () => {
    const r = await run([recent(1), never]);
    expect(r.sincronizadas).toEqual(["nunca-lida"]);
  });
});
