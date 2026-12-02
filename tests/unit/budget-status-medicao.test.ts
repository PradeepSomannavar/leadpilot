import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { getBudgetStatus } from "@/lib/ai/budget/check";
import { PONTO_TRANSCRICAO_DE_AUDIO } from "@/lib/ai/pontos/registro";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

const ORG = "22222222-2222-4222-8222-222222222222";

interface Filter {
  metodo: string;
  args: unknown[];
}

const ROW = {
  organization_id: ORG,
  monthly_limit_cents: 5000,
  current_month_consumed_cents: 999_999,
  alarm_threshold_pct: 80,
  enforcement_mode: "avisar",
  enforcement_effective_at: null,
  current_period_start: "2026-03-01",
  last_alarm_sent_at: null,
  updated_at: "2026-08-15T00:00:00.000Z",
};

function ofAdmin(opts: {
  gastoDaRegua?: number | null;
  erroDaRegua?: string;
  itensBloqueio?: number;
  chamadasSemPreco?: number;
  erroSemPreco?: string;

  linhasDeLlmCalls?: RowOfLlmCalls[];
}) {
  const filters: Record<string, Filter[]> = {};

  const from = (table: string) => {
    filters[table] ??= [];
    const records = (metodo: string, args: unknown[]) => {
      filters[table]!.push({ metodo, args });
      return chain;
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = {
      select: (...a: unknown[]) => records("select", a),
      eq: (...a: unknown[]) => records("eq", a),
      neq: (...a: unknown[]) => records("neq", a),
      or: (...a: unknown[]) => records("or", a),
      is: (...a: unknown[]) => records("is", a),
      gte: (...a: unknown[]) => records("gte", a),
      maybeSingle: async () => ({ data: table === "ai_budgets" ? ROW : null, error: null }),
      then: (res: (v: unknown) => unknown) =>
        Promise.resolve(
          table === "llm_calls"
            ? {
                count: opts.linhasDeLlmCalls
                  ? opts.linhasDeLlmCalls.filter((l) => filters[table]!.every((f) => passes(l, f))).length
                  : (opts.chamadasSemPreco ?? 0),
                error: opts.erroSemPreco ? { message: opts.erroSemPreco } : null,
              }
            : { count: opts.itensBloqueio ?? 0, error: null },
        ).then(res),
    };
    return chain;
  };

  const rpc = async () =>
    opts.erroDaRegua
      ? { data: null, error: { message: opts.erroDaRegua } }
      : { data: opts.gastoDaRegua ?? 0, error: null };

  return { cliente: { from, rpc }, filtros: filters };
}

type RowOfLlmCalls = Record<string, string | number | null>;

function condition(l: RowOfLlmCalls, col: string, op: string, val: unknown): boolean {
  const v = l[col] ?? null;
  if (op === "is") return val === null || val === "null" ? v === null : v === val;
  if (v === null) return false;
  if (op === "eq") return v === val;
  if (op === "neq") return v !== val;
  if (op === "gte") return String(v) >= String(val);
  const list = String(val).replace(/^\(|\)$/g, "").split(",");
  if (op === "in") return list.includes(String(v));
  if (op === "not.in") return !list.includes(String(v));
  throw new Error(`filtro não suportado pelo dublê: ${op}`);
}

function passes(l: RowOfLlmCalls, f: Filter): boolean {
  if (f.metodo === "select") return true;
  if (f.metodo !== "or") return condition(l, String(f.args[0]), f.metodo, f.args[1]);

  const termos = String(f.args[0]).split(/,(?![^(]*\))/);
  return termos.some((t) => {
    const m = /^([a-z_]+)\.(not\.in|in|is|eq|neq)\.(.*)$/.exec(t);
    if (!m) throw new Error(`termo de or não suportado pelo dublê: ${t}`);
    return condition(l, m[1]!, m[2]!, m[3]);
  });
}

function install(opts: Parameters<typeof ofAdmin>[0]) {
  const { cliente: customer, filtros: filters } = ofAdmin(opts);
  vi.mocked(createAdminClient).mockReturnValue(
    customer as unknown as ReturnType<typeof createAdminClient>,
  );
  return filters;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the measuring hole is measured, not assumed", () => {
  it("ask for THIS MONTH's calls at no known cost", () => {
    const filters = install({ chamadasSemPreco: 3 });
    return getBudgetStatus(ORG).then(() => {
      const llm = filters["llm_calls"] ?? [];
      expect(llm.length, "ninguém perguntou nada a llm_calls").toBeGreaterThan(0);


      expect(
        llm.some((f) => f.metodo === "is" && f.args[0] === "cost_cents" && f.args[1] === null),
        "a pergunta não filtra por custo desconhecido — está medindo outra coisa",
      ).toBe(true);
      expect(
        llm.some((f) => f.metodo === "eq" && f.args[0] === "organization_id" && f.args[1] === ORG),
        "consulta sem filtro de organização: service role bypassa RLS",
      ).toBe(true);
      const window = llm.find((f) => f.metodo === "gte" && f.args[0] === "created_at");
      expect(window, "sem janela: um modelo sem preço de 2024 acenderia o aviso para sempre").toBeDefined();
      const start = new Date(String(window?.args[1]));
      const now = new Date();
      expect(start.getUTCDate()).toBe(1);
      expect(start.getUTCMonth()).toBe(now.getUTCMonth());
      expect(start.getUTCFullYear()).toBe(now.getUTCFullYear());
    });
  });

  describe("what is a hole and what is zero cost per construction", () => {

    const withoutCost = (extra: RowOfLlmCalls): RowOfLlmCalls => ({
      organization_id: ORG,
      cost_cents: null,
      status: "ok",
      purpose: "agent_reply",
      origem_da_escolha: null,
      created_at: new Date().toISOString(),
      ...extra,
    });
    const warns = async (row: RowOfLlmCalls): Promise<boolean> => {
      install({ linhasDeLlmCalls: [row] });
      return (await getBudgetStatus(ORG)).gasto_incompleto;
    };

    it("positive control: shift call with no known price turns on the warning", async () => {
      expect(await warns(withoutCost({}))).toBe(true);
    });

    it("the fault does not light up: the provider refused, no tokens were charged", async () => {
      expect(await warns(withoutCost({ status: "erro" }))).toBe(false);
    });

    it("transcription by services (steps 1 to 3) does not light up: own price, no tokens", async () => {
      for (const origin of ["servico_da_instalacao", "padrao_openai_compativel", "padrao_openrouter"]) {
        expect(
          await warns(withoutCost({ purpose: PONTO_TRANSCRICAO_DE_AUDIO, origem_da_escolha: origin })),
          `degrau ${origin} acendeu o aviso`,
        ).toBe(false);
      }
    });

    it("transcription by organization model (step 4) NO price ON: LLM is charged per token", async () => {


      expect(
        await warns(withoutCost({ purpose: PONTO_TRANSCRICAO_DE_AUDIO, origem_da_escolha: "modelo_da_organizacao" })),
      ).toBe(true);
    });

    it("transcription without recorded origin lights up: if in doubt, the measurement warns", async () => {
      expect(await warns(withoutCost({ purpose: PONTO_TRANSCRICAO_DE_AUDIO }))).toBe(true);
    });

    it("line from another organization or from another month does not light up", async () => {
      expect(await warns(withoutCost({ organization_id: "outra" }))).toBe(false);
      expect(await warns(withoutCost({ created_at: "2001-01-01T00:00:00.000Z" }))).toBe(false);
    });
  });

  it("with calls without price in the month, the contract warns", async () => {
    install({ chamadasSemPreco: 1 });
    expect((await getBudgetStatus(ORG)).gasto_incompleto).toBe(true);
  });

  it("without any, no warning (negative control)", async () => {
    install({ chamadasSemPreco: 0 });
    expect((await getBudgetStatus(ORG)).gasto_incompleto).toBe(false);
  });

  it("query that FAILS doesn't invent a hole, but it also doesn't shut up", async () => {


    install({ erroSemPreco: "PostgREST fora" });
    expect((await getBudgetStatus(ORG)).gasto_incompleto).toBe(false);
    expect(vi.mocked(logger.warn)).toHaveBeenCalled();
  });
});

describe("the number displayed is the number that decides", () => {
  it("the expense comes from the ruler, not the materialized column", async () => {
    install({ gastoDaRegua: 1234 });
    const status = await getBudgetStatus(ORG);
    expect(status.current_month_consumed_cents).toBe(1234);
    expect(status.pct).toBe(24.68);
  });

  it("ruler out of the air degrades to the spine — and LOGA the fall", async () => {
    install({ erroDaRegua: "function does not exist" });
    const status = await getBudgetStatus(ORG);
    expect(status.current_month_consumed_cents).toBe(999_999);
    expect(vi.mocked(logger.warn)).toHaveBeenCalled();
  });

  it("`blocked_now` comes from the only real producer: an open budget_exceeded", async () => {
    install({ itensBloqueio: 1 });
    expect((await getBudgetStatus(ORG)).blocked_now).toBe(true);
    install({ itensBloqueio: 0 });
    expect((await getBudgetStatus(ORG)).blocked_now).toBe(false);
  });

  it("`blocked_now` only talks about the ORG's budget: the warning about the PLAN ceiling does not enter the account", async () => {
    const filters = install({ itensBloqueio: 0 });
    await getBudgetStatus(ORG);
    const lock = filters["agent_inbox_items"] ?? [];
    expect(lock.some((f) => f.metodo === "eq" && f.args[0] === "kind" && f.args[1] === "budget_exceeded")).toBe(true);
    expect(lock.filter((f) => f.metodo === "or").map((f) => f.args[0])).toEqual([
      "ref_kind.is.null,ref_kind.eq.ai_budget",
    ]);
  });
});
