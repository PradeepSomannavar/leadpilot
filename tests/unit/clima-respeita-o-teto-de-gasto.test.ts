import { beforeEach, describe, expect, it, vi } from "vitest";

const envMock: Record<string, string> = {
  ANTHROPIC_API_KEY: "sk-ant-teste",
  AI_GATEWAY_API_KEY: "",
  OPENROUTER_API_KEY: "",
  OPENAI_API_KEY: "",
};
vi.mock("@/lib/env", () => ({
  get env() {
    return envMock;
  },
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/ai/log-invocation", () => ({ logInvocation: vi.fn() }));
vi.mock("@/lib/ai/cost", () => ({ computeCost: vi.fn(async () => 1) }));
vi.mock("@/lib/ai/gateway-binding", () => ({ resolverModeloDoPonto: vi.fn() }));
vi.mock("@/lib/ai/budget/check", () => ({ getBudgetStatus: vi.fn() }));
vi.mock("ai", () => ({ generateObject: vi.fn() }));

import { generateObject } from "ai";

import { getBudgetStatus, type BudgetStatus } from "@/lib/ai/budget/check";
import { resolverModeloDoPonto } from "@/lib/ai/gateway-binding";
import { logInvocation } from "@/lib/ai/log-invocation";
import type { EventRow } from "@/lib/event-log/dispatcher";
import { createAdminClient } from "@/lib/supabase/admin";
import { processSentiment } from "@/workers/ai-sentiment-worker";

const ORG = "11111111-1111-4111-8111-111111111111";
const MSG = "22222222-2222-4222-8222-222222222222";
const CONV = "33333333-3333-4333-8333-333333333333";
const SESSION = "44444444-4444-4444-8444-444444444444";
const AGENT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const YESTERDAY = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

type Row = Record<string, unknown>;

function doAdmin(database: Record<string, Row[]>, rpcs: Row[]) {
  const from = (table: string) => {
    const filters: Array<[string, string, unknown]> = [];
    let account = false;
    const resolve = () => {
      let rows = [...(database[table] ?? [])];
      for (const [op, col, val] of filters) {
        if (op === "eq") rows = rows.filter((l) => l[col] === val);
        if (op === "is") rows = rows.filter((l) => (l[col] ?? null) === val);
      }
      return rows;
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = new Proxy(
      {},
      {
        get: (_a, prop: string) => {
          if (prop === "maybeSingle" || prop === "single") {
            return () => Promise.resolve({ data: resolve()[0] ?? null, error: null });
          }
          if (prop === "then") {
            return (ok: (v: unknown) => unknown, failure?: (e: unknown) => unknown) =>
              Promise.resolve(
                account
                  ? { data: null, count: resolve().length, error: null }
                  : { data: resolve(), error: null },
              ).then(ok, failure);
          }
          return (...args: unknown[]) => {
            if (prop === "eq" || prop === "is") filters.push([prop, args[0] as string, args[1]]);
            if (prop === "select" && (args[1] as { count?: string } | undefined)?.count) account = true;
            return chain;
          };
        },
      },
    );
    return chain;
  };
  return {
    from,
    rpc: (name: string, args: Row) => {
      rpcs.push({ nome: name, ...args });
      return Promise.resolve({ data: null, error: null });
    },
  };
}

function database(o: { modo: string | null; avisosNoMes: number }): Record<string, Row[]> {
  return {
    messages: [
      {
        id: MSG,
        organization_id: ORG,
        conversation_id: CONV,
        body: "estou esperando há uma semana e ninguém me responde",
        direction: "inbound",
        metadata: {},
      },
    ],


    conversations: [
      {
        id: CONV,
        organization_id: ORG,
        channel_session_id: SESSION,
        active_ai_agent_id: null,
        organizations: { status: "active" },
      },
    ],
    ai_agents: [
      {
        id: AGENT,
        organization_id: ORG,
        config: { sentiment_threshold: 0.3 },
        kind: "mcp_agent",
        is_active: true,
        is_default: true,
        priority: 0,
        created_at: "2026-01-01T00:00:00.000Z",
        published_version_id: "v1",
        archived_at: null,
        paused_at: null,
      },
    ],
    ai_agent_versions: [
      { id: "v1", organization_id: ORG, agent_id: AGENT, channel_session_id: SESSION, status: "published" },
    ],
    ai_budgets: o.modo === null ? [] : [{ organization_id: ORG, enforcement_mode: o.modo }],
    agent_inbox_items: Array.from({ length: o.avisosNoMes }, (_, i) => ({
      id: `aviso-${i}`,
      organization_id: ORG,
      kind: "budget_warning",
    })),
  };
}

function snapshot(modo: "avisar" | "bloquear"): BudgetStatus {
  return {
    organization_id: ORG,
    monthly_limit_cents: 1000,
    current_month_consumed_cents: 1500,
    pct: 150,
    alarm_threshold_pct: 80,
    enforcement_mode: modo,
    enforcement_effective_at: YESTERDAY,
    enforcement_env: "on",
    blocked_now: false,
    gasto_incompleto: false,
    current_period_start: "2026-10-01",
    last_alarm_sent_at: null,
    updated_at: new Date().toISOString(),
  };
}

const event = {
  id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  organization_id: ORG,
  entity_id: MSG,
  payload: { message_id: MSG, conversation_id: CONV },
} as unknown as EventRow;

async function run(o: { modo: "avisar" | "bloquear" | "off" | null; avisosNoMes: number }) {
  const rpcs: Row[] = [];
  vi.mocked(createAdminClient).mockReturnValue(
    doAdmin(database(o), rpcs) as unknown as ReturnType<typeof createAdminClient>,
  );
  if (o.modo === "avisar" || o.modo === "bloquear") {
    vi.mocked(getBudgetStatus).mockResolvedValue(snapshot(o.modo));
  }
  const result = await processSentiment(event);
  return { resultado: result, rpcs };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(resolverModeloDoPonto).mockResolvedValue({
    model: "modelo-dublê",
    modelId: "anthropic/claude-haiku-4-5",
  } as unknown as Awaited<ReturnType<typeof resolverModeloDoPonto>>);
  vi.mocked(generateObject).mockResolvedValue({
    object: { sentiment_score: 0.1, reasoning_short: "cliente irritado com a demora" },
    usage: { inputTokens: 10, outputTokens: 5 },
  } as unknown as Awaited<ReturnType<typeof generateObject>>);
});

describe("conversation climate × AI spending cap", () => {
  it("'stop the AI' + roof broken + already warned: DO NOT call LLM and record the reason", async () => {
    const { resultado: result, rpcs } = await run({ modo: "bloquear", avisosNoMes: 1 });

    expect(result).toEqual({ skipped: true, reason: "orcamento_de_ia_estourado" });
    expect(generateObject, "o classificador foi cobrado com o teto estourado").not.toHaveBeenCalled();

    expect(logInvocation).not.toHaveBeenCalled();
    expect(rpcs.filter((r) => r["p_event_type"] === "ai.sentiment_alert")).toHaveLength(0);
  });

  it("'just let me know' with the roof blown CONTINUES measuring", async () => {
    const { resultado: result, rpcs } = await run({ modo: "avisar", avisosNoMes: 1 });

    expect(result.skipped).toBe(false);
    expect(generateObject).toHaveBeenCalledTimes(1);
    expect(logInvocation).toHaveBeenCalled();
    expect(rpcs.filter((r) => r["p_event_type"] === "ai.sentiment_alert")).toHaveLength(1);
  });

  it("'stopping AI' without warning in the month still measures — no one is stopped without being warned", async () => {
    const { resultado: result } = await run({ modo: "bloquear", avisosNoMes: 0 });

    expect(result.skipped).toBe(false);
    expect(generateObject).toHaveBeenCalledTimes(1);
  });

  it("organization without configured budget measures, without reading the full snapshot", async () => {
    const { resultado: result } = await run({ modo: null, avisosNoMes: 0 });

    expect(result.skipped).toBe(false);
    expect(generateObject).toHaveBeenCalledTimes(1);
    expect(getBudgetStatus).not.toHaveBeenCalled();
  });

  it("off mode measures, without reading the complete snapshot", async () => {
    const { resultado: result } = await run({ modo: "off", avisosNoMes: 5 });

    expect(result.skipped).toBe(false);
    expect(getBudgetStatus).not.toHaveBeenCalled();
  });
});
