import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  decidirOrcamento,
  SQL_ORCAMENTO,
  TITULO_TETO_DO_PLANO,
} from "@/lib/agent-engine/edge/llm/orcamento";



vi.mock("@/lib/crypto/aes_gcm", async (original) => ({
  ...(await original<typeof import("@/lib/crypto/aes_gcm")>()),
  decryptKey: () => "sk-da-organizacao",
}));
import {
  runModelCall,
  LlmBudgetExceededError,
  normalizarErro,
} from "@/lib/agent-engine/edge/llm/run-model-call";
import { esquecerMemoDosModulos } from "@/lib/instalacao/modulos";



beforeEach(() => esquecerMemoDosModulos());

const ORG = "33333333-3333-4333-8333-333333333333";


const SENTINELA = new Error("o provedor foi alcançado");

const YESTERDAY = new Date(Date.now() - 24 * 60 * 60 * 1000);
const TOMORROW = new Date(Date.now() + 24 * 60 * 60 * 1000);


const ARMED_AND_EXCEEDED = {
  teto: 1000,
  modo: "bloquear",
  efetivo_em: YESTERDAY,
  limiar_pct: 80,
  gasto: "1500.0000",
  avisado_antes: true,
};

interface State {

  config?: Record<string, unknown>;

  gate?: Record<string, unknown> | "erro" | "vazio";

  resolvedorQuebrado?: boolean;

  plano?: { teto: number | null; gasto?: string } | "42883";

  byok?: boolean;

  cobranca?: boolean | "erro";
}

function poolFalse(state: State) {
  const sqls: string[] = [];
  const inboxInserts: unknown[][] = [];
  const llmCallInserts: unknown[][] = [];

  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    sqls.push(sql);
    if (sql.includes("fn_cobranca_ligada")) {
      if (state.cobranca === "erro") {
        throw Object.assign(new Error("function public.fn_cobranca_ligada() does not exist"), { code: "42883" });
      }
      return { rows: [{ ligada: state.cobranca ?? true }] };
    }
    if (sql.includes("fn_limite_do_plano")) {
      if (state.plano === "42883") {
        throw Object.assign(new Error("function public.fn_limite_do_plano(uuid, text) does not exist"), {
          code: "42883",
        });
      }
      const p = state.plano ?? { teto: null };
      return { rows: [{ teto: p.teto, gasto: p.teto === null ? null : (p.gasto ?? "0") }] };
    }
    if (sql.includes("fn_gasto_de_ia_do_mes")) {
      if (state.gate === "erro") {
        throw Object.assign(new Error('relation "ai_budgets" does not exist'), { code: "42P01" });
      }
      if (state.gate === "vazio") return { rows: [] };
      return { rows: [{ ...ARMED_AND_EXCEEDED, ...(state.gate ?? {}) }] };
    }
    if (sql.includes("left join ai_budgets")) {
      if (state.resolvedorQuebrado === true) {
        throw Object.assign(new Error('column b.enforcement_mode does not exist'), { code: "42703" });
      }
      return {
        rows: [
          {
            llm: { provider: "anthropic", default_model: "claude-padrao", params: {}, enabled_models: [] },
            teto: 1000,
            modo: "bloquear",
            efetivo_em: YESTERDAY,
            limiar_pct: 80,
            ...(state.config ?? {}),
          },
        ],
      };
    }
    if (sql.includes("settings->'llm'")) {

      return { rows: [{ llm: { provider: "anthropic", default_model: "claude-padrao" } }] };
    }
    if (sql.includes("ai_purpose_bindings")) return { rows: [] };
    if (sql.includes("ai_provider_credentials")) {
      return {
        rows: state.byok
          ? [{ id: "cred-1", api_key_encrypted: Buffer.alloc(1), api_key_iv: Buffer.alloc(1), api_key_tag: Buffer.alloc(1) }]
          : [],
      };
    }
    if (sql.includes("insert into agent_inbox_items")) {
      inboxInserts.push(params);
      return { rows: [] };
    }
    if (sql.includes("insert into llm_calls")) {
      llmCallInserts.push(params);
      return { rows: [{ id: "call-1" }] };
    }
    return { rows: [] };
  });

  return { pool: { query } as never, query, sqls, inboxInserts, llmCallInserts };
}


function registryThatRecords() {
  const invocations: string[] = [];
  const factory = (key: string, template: string) => {
    invocations.push(template);
    return {
      specificationVersion: "v3",
      provider: "anthropic",
      modelId: template,
      doGenerate: async () => {
        throw SENTINELA;
      },
    } as never;
  };
  return {
    invocacoes: invocations,
    registry: { anthropic: factory, openai: factory, google: factory, openrouter: factory },
  };
}

function loggerFalse() {
  const rows: Array<{ nivel: string; msg: string; campos: Record<string, unknown> }> = [];
  const push = (level: string) => (msg: string, fields: Record<string, unknown> = {}) =>
    void rows.push({ nivel: level, msg, campos: fields });
  return { linhas: rows, log: { info: push("info"), warn: push("warn"), error: push("error") } };
}

async function call(
  state: State,
  cfg: { budgetEnforcement?: "on" | "avisar" | "off" } = {},
  input: Record<string, unknown> = {},
) {
  const p = poolFalse(state);
  const r = registryThatRecords();
  const l = loggerFalse();
  let launched: unknown = null;
  try {
    await runModelCall(
      p.pool,
      { anthropicApiKey: "sk-ant-x", cacheTtl: "1h", ...cfg },
      { tenantId: ORG, messages: [{ role: "user", content: "oi" }], ...input } as never,
      { registry: r.registry as never, log: l.log },
    );
  } catch (err) {
    launched = err;
  }
  return { ...p, ...r, ...l, lancou: launched };
}

describe("the budget gate reads ai_budgets and executes the verdict", () => {
  describe("positive control — all six conditions met BLOCK", () => {
    it("refuses before touching the provider, and the error is the type", async () => {
      const r = await call({});
      expect(r.lancou).toBeInstanceOf(LlmBudgetExceededError);

      expect(r.invocacoes).toEqual([]);
    });

    it("opens UM budget_exceeded with ref_kind, which is what allows you to close it later", async () => {
      const r = await call({});
      expect(r.inboxInserts).toHaveLength(1);
      const sqlInsert = r.sqls.find(
        (s) => s.includes("insert into agent_inbox_items") && !s.includes("fn_gasto_de_ia_do_mes"),
      );
      expect(sqlInsert).toMatch(/ref_kind/);
      expect(sqlInsert).toMatch(/'ai_budget'/);

      expect(sqlInsert).toMatch(/not exists/i);
    });

    it("the warning text speaks to a layman, not the schema", async () => {
      const r = await call({});
      const [, titulo, body] = r.inboxInserts[0] as [string, string, string];
      expect(titulo).toBe("The AI spending limit was reached");
      expect(body).not.toMatch(/settings|jsonb|monthly_budget_cents|org\b/i);

      expect(body).toContain("US$ 15,00");
      expect(body).toContain("US$ 10,00");
      expect(body).toContain("AI Usage › Budget");
    });

    it("the refusal becomes an ERROR line in llm_calls — the Executions screen shows it", async () => {
      const r = await call({});
      expect(r.llmCallInserts).toHaveLength(1);
      const params = r.llmCallInserts[0] as unknown[];
      expect(params).toContain("orcamento_esgotado");
    });

    it("the typed error is classified, it does not fall into 'unknown_error'", () => {
      expect(normalizarErro(new LlmBudgetExceededError()).error_code).toBe("orcamento_esgotado");
    });

    it("is marked as terminal — the queue needs to distinguish veto from incident", () => {
      expect(new LlmBudgetExceededError().terminal).toBe(true);
    });
  });

  describe("no one is strangled: every refusal of pure function reaches the seam", () => {
    it("'off' mode with spending 10x the SEGUE ceiling — and without going to the bank", async () => {
      const r = await call({ config: { modo: "off" } });
      expect(r.lancou).toBe(SENTINELA);
      expect(r.sqls).not.toContain(SQL_ORCAMENTO);
    });

    it("organization WITHOUT line in ai_budgets SEGUE (left join returns null)", async () => {
      const r = await call({
        config: { modo: null, teto: null, efetivo_em: null, limiar_pct: null },
      });
      expect(r.lancou).toBe(SENTINELA);
      expect(r.sqls).not.toContain(SQL_ORCAMENTO);
    });

    it("'warn' mode in the bank NEVER blocks, no matter how much the expense passes", async () => {
      const r = await call({ config: { modo: "avisar" }, gate: { modo: "avisar" } });
      expect(r.lancou).toBe(SENTINELA);
      expect(r.linhas.some((l) => l.nivel === "warn" && l.msg.includes("passou do aviso"))).toBe(true);
    });

    it("ceiling 0 FOLLOW — 0 is 'no limit' on the screen, and was 'blocks all' on the gate", async () => {
      const r = await call({ gate: { teto: 0, gasto: "0" } });
      expect(r.lancou).toBe(SENTINELA);
    });

    it("ceiling below the floor of US$ 1.00 SEGUE — it is a unit error, not a budget", async () => {
      const r = await call({ gate: { teto: 99, gasto: "5000" } });
      expect(r.lancou).toBe(SENTINELA);
    });

    it("unexpired grace period at the latest, notify", async () => {
      const r = await call({ gate: { efetivo_em: TOMORROW } });
      expect(r.lancou).toBe(SENTINELA);
    });

    it("without warning this month, the first intersection warns and FOLLOWS", async () => {
      const r = await call({ gate: { avisado_antes: false } });
      expect(r.lancou).toBe(SENTINELA);
      expect(r.linhas.some((l) => l.nivel === "warn" && l.msg.includes("passou do aviso"))).toBe(true);
    });

    it("purpose exempt FOLLOW — blocking diagnosis or guardrail is the wrong cut", async () => {
      for (const purpose of ["connection_test", "jailbreak_detect", "promise_semantic"]) {
        const r = await call({}, {}, { purpose });
        expect(r.lancou, `purpose ${purpose} foi bloqueado`).toBe(SENTINELA);
      }
    });
  });

  describe("the emergency lever reaches the gate", () => {
    it("AI_BUDGET_ENFORCEMENT=off shuts down the protection and does not even consult the bank", async () => {
      const r = await call({}, { budgetEnforcement: "off" });
      expect(r.lancou).toBe(SENTINELA);
      expect(r.sqls.some((s) => s.includes("fn_gasto_de_ia_do_mes"))).toBe(false);
    });

    it("AI_BUDGET_ENFORCEMENT=warn downgrades block to warning", async () => {
      const r = await call({}, { budgetEnforcement: "avisar" });
      expect(r.lancou).toBe(SENTINELA);
    });

    it("config without the key behaves like 'on' — seam does not create its own default", async () => {
      const r = await call({}, {});
      expect(r.lancou).toBeInstanceOf(LlmBudgetExceededError);
    });
  });

  describe("failure OPEN in action, OPEN in information", () => {
    it("the failing budget query DOES NOT block — and the cause goes to the log", async () => {
      const r = await call({ gate: "erro" });

      expect(r.lancou).toBe(SENTINELA);
      const notice = r.linhas.find((l) => l.nivel === "warn" && l.msg.includes("orçamento"));
      expect(notice, "seguiu em SILÊNCIO — a frase tranquilizadora sem a causa").toBeDefined();


      expect(JSON.stringify(notice?.campos)).toMatch(/does not exist/);
    });

    it("statement without a line (impossible world) also FOLLOWS, and warns", async () => {
      const r = await call({ gate: "vazio" });
      expect(r.lancou).toBe(SENTINELA);
      expect(r.linhas.some((l) => l.nivel === "warn")).toBe(true);
    });

    it("non-existent column (clone with update.sh swallowed) falls in the legacy query and FOLLOWS", async () => {
      const r = await call({ resolvedorQuebrado: true });
      expect(r.lancou).toBe(SENTINELA);
      expect(r.sqls.filter((s) => s.includes("settings->'llm'")).length).toBeGreaterThanOrEqual(2);
      const notice = r.linhas.find((l) => l.nivel === "warn");
      expect(JSON.stringify(notice?.campos)).toMatch(/42703/);
    });
  });

  describe("the plan's AI ceiling", () => {
    const EXCEEDED = { teto: 1000, gasto: "1500.0000" };

    it("⭐ broken with the installation key BLOCKS, even with the org's budget set to 'off'", async () => {
      const r = await call({ config: { modo: "off" }, plano: EXCEEDED });
      expect(r.lancou).toBeInstanceOf(LlmBudgetExceededError);
      expect((r.lancou as Error).message).toMatch(/plano/);
      expect(r.invocacoes).toEqual([]);
      const sqlItem = r.sqls.find((s) => s.startsWith("insert into agent_inbox_items"));
      expect(sqlItem).toMatch(/'plano'/);
      expect(sqlItem, "o dedup não olha o ref_kind: o aviso da org calaria o do plano").toMatch(
        /and ref_kind = 'plano'/,
      );
      expect((r.inboxInserts[0] as unknown[])[1]).toBe(TITULO_TETO_DO_PLANO);
      expect(r.llmCallInserts[0] as unknown[]).toContain("orcamento_esgotado");
      expect(r.sqls).not.toContain(SQL_ORCAMENTO);
    });

    it("below the plan ceiling, the org's budget continues to decide (and blocks with HIS item)", async () => {
      const r = await call({ plano: { teto: 5000, gasto: "100" } });
      expect(r.lancou).toBeInstanceOf(LlmBudgetExceededError);
      const sqlItem = r.sqls.find((s) => s.startsWith("insert into agent_inbox_items"));
      expect(sqlItem).toMatch(/and ref_kind = 'ai_budget'/);
    });

    it("AI_BUDGET_ENFORCEMENT=off turns off the plan ceiling and does not even consult it (D-9)", async () => {
      const r = await call({ plano: EXCEEDED }, { budgetEnforcement: "off" });
      expect(r.lancou).toBe(SENTINELA);
      expect(r.sqls.some((s) => s.includes("fn_limite_do_plano"))).toBe(false);
    });

    it("BYOK: the organization key never consults the plan ceiling", async () => {
      const r = await call({ byok: true, config: { modo: "off" }, plano: EXCEEDED });
      expect(r.lancou).toBe(SENTINELA);
      expect(r.sqls.some((s) => s.includes("fn_limite_do_plano"))).toBe(false);
    });

    it("exempt purpose continues even with the plan exploded", async () => {
      const r = await call({ config: { modo: "off" }, plano: EXCEEDED }, {}, { purpose: "connection_test" });
      expect(r.lancou).toBe(SENTINELA);
    });

    it("⭐ 42883 in the ceiling query: the org's budget CONTINUES applied, the cause goes to the log, and SQL_CONFIG_COM_ORCAMENTO has not changed", async () => {
      const r = await call({ plano: "42883" });
      expect(r.lancou).toBeInstanceOf(LlmBudgetExceededError);
      expect(r.sqls.find((s) => s.startsWith("insert into agent_inbox_items"))).toMatch(/'ai_budget'/);
      const notice = r.linhas.find((l) => l.nivel === "warn" && l.msg.includes("teto do plano"));
      expect(notice, "o teto do plano falhou em SILÊNCIO").toBeDefined();
      expect(JSON.stringify(notice?.campos)).toMatch(/42883/);
      const config = r.sqls.find((s) => s.includes("left join ai_budgets"));
      expect(config).toBeDefined();
      expect(config).not.toMatch(/fn_limite_do_plano/);
      expect(r.sqls.filter((s) => s.includes("settings->'llm'"))).toHaveLength(1);
    });

    it("42883 with the org budget 'off': the call FOLLOWS (open failure)", async () => {
      const r = await call({ config: { modo: "off" }, plano: "42883" });
      expect(r.lancou).toBe(SENTINELA);
    });

    it("⭐ billing OFF: the plan ceiling statement doesn’t even come out", async () => {
      const r = await call({ cobranca: false, config: { modo: "off" }, plano: EXCEEDED });
      expect(r.lancou).toBe(SENTINELA);
      expect(r.sqls.some((s) => s.includes("fn_limite_do_plano"))).toBe(false);
    });

    it("⭐ the billing key is read ONCE per memo window, not every call", async () => {
      const first = await call({ cobranca: false, config: { modo: "off" } });
      const second = await call({ cobranca: false, config: { modo: "off" } });
      expect(first.sqls.filter((s) => s.includes("fn_cobranca_ligada"))).toHaveLength(1);
      expect(second.sqls.some((s) => s.includes("fn_cobranca_ligada"))).toBe(false);
    });

    it("reading the charge key fails: the plan ceiling does not rotate and the call CONTINUES (open failure, like 42883)", async () => {
      const r = await call({ cobranca: "erro", config: { modo: "off" }, plano: EXCEEDED });
      expect(r.lancou).toBe(SENTINELA);
      expect(r.sqls.some((s) => s.includes("fn_limite_do_plano"))).toBe(false);
    });
  });

  describe("the cost shortcut agrees with the pure function", () => {
    const EVERYTHING_MORE_ASK_LOCK = {
      tetoCents: 1000,
      gastoCents: 999_999,
      efetivoEm: YESTERDAY,
      agora: new Date(),
      purpose: "agent_turn",
      limiarPct: 80,
      avisadoNesteMes: true,
    } as const;

    it("'off' mode returns 'follow' even with everything else asking for blocking", () => {
      expect(
        decidirOrcamento({ ...EVERYTHING_MORE_ASK_LOCK, modo: "off", chave: "on" }).acao,
      ).toBe("seguir");
    });

    it("'off' key returns 'follow' even with everything else asking for blocking", () => {
      expect(
        decidirOrcamento({ ...EVERYTHING_MORE_ASK_LOCK, modo: "bloquear", chave: "off" }).acao,
      ).toBe("seguir");
    });

    it("and control: without either shortcut, the same state BLOCKS", () => {
      expect(
        decidirOrcamento({ ...EVERYTHING_MORE_ASK_LOCK, modo: "bloquear", chave: "on" }).acao,
      ).toBe("bloquear");
    });
  });
});
