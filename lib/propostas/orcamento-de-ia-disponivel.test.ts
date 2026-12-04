// lib/propostas/orcamento-de-ia-disponivel.test.ts
import { describe, expect, it, vi, beforeEach } from "vitest";
import { orcamentoDeIaDisponivel } from "./orcamento-de-ia-disponivel";

interface WorldOpts {

  orcamento?: Record<string, unknown> | "erro" | undefined;

  gasto?: number | string;

  gastoErro?: boolean;

  avisadoNesteMes?: boolean;
}

function buildDb(opts: WorldOpts = {}) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db: any = {
    from: vi.fn((table: string) => {
      if (table === "ai_budgets") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => {
                if (opts.orcamento === "erro") throw new Error("db fora do ar");
                if (opts.orcamento === undefined) return { data: null, error: null };
                return { data: opts.orcamento, error: null };
              },
            }),
          }),
        };
      }
      if (table === "agent_inbox_items") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                gte: () => ({
                  limit: async () => ({ data: opts.avisadoNesteMes ? [{ id: "aviso-1" }] : [], error: null }),
                }),
              }),
            }),
          }),
        };
      }
      throw new Error(`tabela não mockada: ${table}`);
    }),
    rpc: vi.fn(async (fn: string, _args: unknown) => {
      expect(fn).toBe("fn_gasto_de_ia_do_mes");
      if (opts.gastoErro) throw new Error("permission denied");
      return { data: opts.gasto ?? 0, error: null };
    }),
  };
  return db;
}

const BUDGET_HARD = {
  monthly_limit_cents: 10000,
  enforcement_mode: "bloquear",
  enforcement_effective_at: "2026-01-01T00:00:00Z",
  alarm_threshold_pct: 80,
};

describe("orcamentoDeIaDisponivel", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("modo 'off' or without row in ai_budgets: sempre disponível", async () => {
    expect(await orcamentoDeIaDisponivel(buildDb(), "org-1")).toEqual({ disponivel: true, motivo: null });
    const dbOff = buildDb({ orcamento: { ...BUDGET_HARD, enforcement_mode: "off" }, gasto: 999999 });
    expect(await orcamentoDeIaDisponivel(dbOff, "org-1")).toEqual({ disponivel: true, motivo: null });
  });

  it("gasto abaixo of the teto: disponível", async () => {
    const db = buildDb({ orcamento: BUDGET_HARD, gasto: 5000, avisadoNesteMes: true });
    expect(await orcamentoDeIaDisponivel(db, "org-1")).toEqual({ disponivel: true, motivo: null });
  });

  it("gasto ACIMA of the teto with enforcement 'bloquear' and aviso já dado in the mês: indisponível, with reason legível for leigo", async () => {
    const db = buildDb({ orcamento: BUDGET_HARD, gasto: 15000, avisadoNesteMes: true });
    const r = await orcamentoDeIaDisponivel(db, "org-1");
    expect(r.disponivel).toBe(false);
    expect(r.motivo).toContain("monthly AI budget");
  });

  it("acima of the teto mas without aviso in the mês: disponível (ninguém é bloqueado without ter sido avisado)", async () => {
    const db = buildDb({ orcamento: BUDGET_HARD, gasto: 15000, avisadoNesteMes: false });
    expect(await orcamentoDeIaDisponivel(db, "org-1")).toEqual({ disponivel: true, motivo: null });
  });

  it("error to the consultar (database fora, RLS, rpc negado): degrada for DISPONÍVEL, NEVER lançthe (failure aberta)", async () => {
    expect(await orcamentoDeIaDisponivel(buildDb({ orcamento: "erro" }), "org-1")).toEqual({
      disponivel: true, motivo: null,
    });
    expect(await orcamentoDeIaDisponivel(buildDb({ orcamento: BUDGET_HARD, gastoErro: true }), "org-1")).toEqual({
      disponivel: true, motivo: null,
    });
    await expect(orcamentoDeIaDisponivel(buildDb({ orcamento: "erro" }), "org-1")).resolves.toEqual({
      disponivel: true, motivo: null,
    });
  });

  it("the purpose passado chega the decidirOrcamento: purpose isento nãthe bloqueia same acima of the teto", async () => {
    const db = buildDb({ orcamento: BUDGET_HARD, gasto: 15000, avisadoNesteMes: true });
    expect(await orcamentoDeIaDisponivel(db, "org-1", "on", "connection_test")).toEqual({
      disponivel: true, motivo: null,
    });
  });

  it("without the 4º argumento, the purpose cai in the default proposal_assistant (bloqueia acima of the teto)", async () => {
    const db = buildDb({ orcamento: BUDGET_HARD, gasto: 15000, avisadoNesteMes: true });
    const r = await orcamentoDeIaDisponivel(db, "org-1");
    expect(r.disponivel).toBe(false);
  });
});
