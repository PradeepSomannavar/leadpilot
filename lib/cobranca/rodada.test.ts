import { beforeEach, describe, expect, it, vi } from "vitest";

import { bancoFalso, valorDoFiltro, type BancoFalso, type Cadeia, type Resposta } from "@/tests/helpers/banco-falso-da-cobranca";

const h = vi.hoisted(() => ({ sincronizar: vi.fn(), aplicarRegua: vi.fn() }));
vi.mock("./sincronizar", () => ({ sincronizar: h.sincronizar, aplicarRegua: h.aplicarRegua }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { LIMITE_DA_RECONCILIACAO, rodadaDaCobranca } from "./rodada";

interface World {
  reconciliaveis: Array<{ organization_id: string; relida_em: string | null; precisa_reler: boolean }>;
  todas: string[];
  planos: Array<{ id: string; teto_ia_usd_cents: number }>;
  assinaturasDePlano: Array<{ organization_id: string; plano_id: string }>;
  orgs: Array<{ id: string; status: string; locale: string | null }>;
  gasto: Record<string, number>;
}
let m: World;
let database: BancoFalso;

function reply(c: Cadeia): Resposta {
  if (c.tabela === "cobranca_planos") return { data: m.planos };
  if (c.tabela === "organizations") return { data: m.orgs };
  if (valorDoFiltro(c, "in", "plano_id") !== undefined) return { data: m.assinaturasDePlano };
  return { data: m.todas.map((organization_id) => ({ organization_id })) };
}
function rpc(name: string, args: Record<string, unknown>): Resposta {
  if (name === "fn_cobranca_reconciliaveis") return { data: m.reconciliaveis };
  if (name === "fn_gasto_de_ia_do_mes") return { data: m.gasto[String(args.p_org)] ?? 0 };
  return { data: true };
}

beforeEach(() => {
  vi.clearAllMocks();
  m = { reconciliaveis: [], todas: [], planos: [], assinaturasDePlano: [], orgs: [], gasto: {} };
  database = bancoFalso(reply, rpc);
  h.sincronizar.mockResolvedValue({ tipo: "aplicada", estado: "ativa", mudou: false, acao: "nada" });
  h.aplicarRegua.mockResolvedValue("nada");
});

const run = () => rodadaDaCobranca(database.cliente as never);
const orgsSynchronized = () => h.sincronizar.mock.calls.map((c) => c[1]);

describe("Billing round", () => {
  it("⭐ Rereads only necessary subscriptions, never-read first, at most 50", async () => {
    m.reconciliaveis = [
      ...Array.from({ length: 58 }, (_, i) => ({ organization_id: `lida-${i}`, relida_em: new Date(Date.UTC(2026, 9, 1, i)).toISOString(), precisa_reler: true })),
      { organization_id: "nunca", relida_em: null, precisa_reler: true },
      { organization_id: "fresca", relida_em: new Date().toISOString(), precisa_reler: false },
    ];
    const r = await run();
    expect(orgsSynchronized()).toHaveLength(LIMITE_DA_RECONCILIACAO);
    expect(orgsSynchronized()[0]).toBe("nunca");
    expect(orgsSynchronized()[1]).toBe("lida-0");
    expect(orgsSynchronized()).not.toContain("fresca");
    expect(r.relidas).toBe(50);
  });

  it("⭐ A failed reconciliation read prevents dunning for that company", async () => {
    m.reconciliaveis = [{ organization_id: "A", relida_em: null, precisa_reler: true }];
    m.todas = ["A", "B"];
    h.sincronizar.mockResolvedValue({ tipo: "falhou", erro: "provedor_fora", transitorio: true });
    const r = await run();
    expect(h.aplicarRegua.mock.calls.map((c) => c[1])).toEqual(["B"]);
    expect(r.falhas).toBe(1);
  });

  it("Database-only dunning for companies not reread returns counts by action", async () => {
    m.reconciliaveis = [{ organization_id: "A", relida_em: null, precisa_reler: true }];
    m.todas = ["A", "B", "C", "D"];
    h.sincronizar.mockResolvedValue({ tipo: "aplicada", estado: "em_atraso", mudou: false, acao: "suspender" });
    h.aplicarRegua.mockImplementation(async (_db: unknown, org: string) => ({ B: "avisar", C: "reativar", D: "cancelar_no_provedor" })[org] ?? "nada");
    expect(await run()).toEqual({ relidas: 1, falhas: 0, avisos: 1, suspensas: 1, reativadas: 1, canceladas: 1, avisosDeIa: 0 });
  });

  it("⭐ A providerless queued company includes the dunning action already executed by synchronization in the summary", async () => {
    m.reconciliaveis = [{ organization_id: "A", relida_em: null, precisa_reler: true }];
    h.sincronizar.mockResolvedValue({ tipo: "sem_provedor", acao: "suspender" });
    expect(await run()).toMatchObject({ relidas: 0, falhas: 0, suspensas: 1 });
  });

  it("One company's failure does not abort the round", async () => {
    m.todas = ["A", "B"];
    h.aplicarRegua.mockImplementation(async (_db: unknown, org: string) => {
      if (org === "A") throw new Error("boom");
      return "avisar";
    });
    expect(await run()).toMatchObject({ falhas: 1, avisos: 1 });
  });

  it("80% AI notice: only operational companies between 80% and 100% of the cap, with spend in text", async () => {
    m.planos = [{ id: "p1", teto_ia_usd_cents: 1000 }];
    m.assinaturasDePlano = [
      { organization_id: "A", plano_id: "p1" },
      { organization_id: "B", plano_id: "p1" },
      { organization_id: "C", plano_id: "p1" },
    ];
    m.orgs = [
      { id: "A", status: "active", locale: "pt-BR" },
      { id: "B", status: "suspended", locale: "pt-BR" },
      { id: "C", status: "active", locale: "pt-BR" },
    ];
    m.gasto = { A: 850, B: 900, C: 1000 };
    const r = await run();
    const notices = database.rpcs.filter((x) => x.nome === "fn_cobranca_avisar_teto_de_ia");
    expect(notices.map((a) => a.args.p_org)).toEqual(["A"]);
    expect(String(notices[0]?.args.p_corpo)).toContain("This month the company has already used US$ 8.50 of the US$ 10.00 included in the plan.");
    expect(r.avisosDeIa).toBe(1);
  });
});
