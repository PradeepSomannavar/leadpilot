import { beforeEach, describe, expect, it, vi } from "vitest";

import { bancoFalso, type Cadeia, type Resposta } from "@/tests/helpers/banco-falso-da-cobranca";

const h = vi.hoisted(() => ({ sincronizar: vi.fn(), aplicarRegua: vi.fn() }));
vi.mock("./sincronizar", () => ({ sincronizar: h.sincronizar, aplicarRegua: h.aplicarRegua }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { rodadaDaCobranca } from "./rodada";

async function run(total: number) {
  const orgs = Array.from({ length: total }, (_, i) => `org-${String(i).padStart(5, "0")}`);
  const readings: Cadeia[] = [];
  const reply = (c: Cadeia): Resposta => {
    if (c.tabela === "cobranca_planos") return { data: [] };
    if (c.tabela === "organizations") return { data: [] };
    readings.push(c);
    const sorted = c.passos.some((p) => p.metodo === "order" && p.args[0] === "organization_id");
    const base = sorted || readings.length % 2 === 1 ? orgs : [...orgs].reverse();
    const range = c.passos.find((p) => p.metodo === "range")?.args as [number, number] | undefined;
    const [from, to] = range ?? [0, total - 1];
    const sliceLocal = base.slice(from, to + 1).slice(0, 1000);
    return { data: sliceLocal.map((organization_id) => ({ organization_id })) };
  };
  const rpc = (name: string): Resposta => (name === "fn_cobranca_reconciliaveis" ? { data: [] } : { data: true });
  await rodadaDaCobranca(bancoFalso(reply, rpc).cliente as never);
  return { chamadas: h.aplicarRegua.mock.calls.map((c) => c[1] as string), leituras: readings, orgs };
}

describe("Round: dunning reaches every subscription even beyond 1,000", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.sincronizar.mockResolvedValue({ tipo: "aplicada", acao: "nada" });
    h.aplicarRegua.mockResolvedValue("nada");
  });

  it.each([999, 1000, 1001, 2000])("%i subscriptions: each organization once, none excluded", async (total) => {
    const r = await run(total);
    expect(new Set(r.chamadas).size).toBe(total);
    expect(r.chamadas).toHaveLength(total);
    expect([...r.chamadas].sort()).toEqual(r.orgs);
  });

  it("AI-limit notice reaches company 1,001 even when organizations is capped at 1,000", async () => {
    const orgs = Array.from({ length: 1001 }, (_, i) => `org-${String(i).padStart(5, "0")}`);
    const replyLocal = (c: Cadeia): Resposta => {
      if (c.tabela === "cobranca_planos") return { data: [{ id: "plano-ia", teto_ia_usd_cents: 100 }] };
      const range = c.passos.find((p) => p.metodo === "range")?.args as [number, number] | undefined;
      const [from, to] = range ?? [0, orgs.length - 1];
      if (c.tabela === "organizations") {
        const ids = c.passos.find((p) => p.metodo === "in")?.args[1] as string[];
        return { data: ids.slice(0, 1000).map((id) => ({ id, status: "active", locale: "pt-BR" })) };
      }
      const sliceLocal2 = orgs.slice(from, to + 1).slice(0, 1000);
      return { data: sliceLocal2.map((organization_id) => ({ organization_id, plano_id: "plano-ia" })) };
    };
    const notified = new Set<string>();
    const rpc = (nameLocal: string, args: Record<string, unknown>): Resposta => {
      if (nameLocal === "fn_cobranca_reconciliaveis") return { data: [] };
      if (nameLocal === "fn_gasto_de_ia_do_mes") return { data: 85 };
      if (nameLocal === "fn_cobranca_avisar_teto_de_ia") notified.add(args.p_org as string);
      return { data: true };
    };
    const database = bancoFalso(replyLocal, rpc);
    const summary = await rodadaDaCobranca(database.cliente as never);
    expect(summary.avisosDeIa).toBe(1001);
    expect([...notified].sort()).toEqual(orgs);
    for (const c of database.cadeias.filter((x) => x.tabela === "organizations")) {
      expect((c.passos.find((p) => p.metodo === "in")?.args[1] as string[]).length).toBeLessThanOrEqual(200);
    }
  });

  it("Every list page requests primary-key ordering", async () => {
    const r = await run(1001);
    expect(r.leituras.length).toBeGreaterThan(1);
    for (const c of r.leituras) {
      expect(c.passos.some((p) => p.metodo === "order" && p.args[0] === "organization_id")).toBe(true);
    }
  });
});
