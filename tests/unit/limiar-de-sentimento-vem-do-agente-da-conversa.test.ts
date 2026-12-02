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
vi.mock("ai", () => ({ generateObject: vi.fn() }));

import { generateObject } from "ai";

import { processSentiment } from "@/workers/ai-sentiment-worker";
import { createAdminClient } from "@/lib/supabase/admin";
import { logInvocation } from "@/lib/ai/log-invocation";
import { resolverModeloDoPonto } from "@/lib/ai/gateway-binding";
import type { EventRow } from "@/lib/event-log/dispatcher";

const ORG = "11111111-1111-4111-8111-111111111111";
const MSG = "22222222-2222-4222-8222-222222222222";
const CONV = "33333333-3333-4333-8333-333333333333";


const SESSION_CLINIC = "44444444-4444-4444-8444-444444444444";
const SESSION_TECHNICAL = "55555555-5555-4555-8555-555555555555";

const SESSION_ORPHAN = "66666666-6666-4666-8666-666666666666";

const AGENT_CLINIC = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const AGENT_TECHNICAL = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const VERSION_CLINIC = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const VERSION_TECHNICAL = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";


const THRESHOLD_CLINIC = 0.9;

const THRESHOLD_TECHNICAL = 0.1;

const THRESHOLD_PATTERN = 0.3;

const NOTE = 0.5;

type Row = Record<string, unknown>;

interface Database {
  messages: Row[];
  conversations: Row[];
  ai_agents: Row[];
  ai_agent_versions: Row[];
}

interface Call {
  op: string;
  args: unknown[];
}

function doAdmin(database: Database, rpcs: Row[]) {
  const from = (table: string) => {
    const calls: Call[] = [];

    const resolve = (): { data: Row[]; error: null } => {
      let rows = [...((database as unknown as Record<string, Row[]>)[table] ?? [])];
      for (const c of calls) {
        if (c.op === "eq") {
          const [col, val] = c.args as [string, unknown];
          rows = rows.filter((l) => l[col] === val);
        } else if (c.op === "is") {
          const [col, val] = c.args as [string, unknown];
          rows = rows.filter((l) => (l[col] ?? null) === val);
        } else if (c.op === "in") {
          const [col, vals] = c.args as [string, unknown[]];
          rows = rows.filter((l) => vals.includes(l[col]));
        }
      }
      const orders = calls.filter((c) => c.op === "order");
      if (orders.length > 0) {
        rows.sort((a, b) => {
          for (const o of orders) {
            const [col, opts] = o.args as [string, { ascending?: boolean } | undefined];
            const asc = opts?.ascending !== false;
            const va = a[col];
            const vb = b[col];
            if (va === vb) continue;
            const smaller = (va as never) < (vb as never) ? -1 : 1;
            return asc ? smaller : -smaller;
          }
          return 0;
        });
      }
      return { data: rows, error: null };
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = new Proxy(
      {},
      {
        get: (target, prop: string) => {
          if (prop === "maybeSingle" || prop === "single") {
            return () => Promise.resolve({ data: resolve().data[0] ?? null, error: null });
          }
          if (prop === "then") {
            return (ok: (v: unknown) => unknown, failure?: (e: unknown) => unknown) =>
              Promise.resolve(resolve()).then(ok, failure);
          }
          return (...args: unknown[]) => {
            calls.push({ op: prop, args });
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

interface Scenario {

  sessaoDaConversa: string;

  agenteGrudado?: string | null;

  somenteLegado?: boolean;

  todosPausados?: boolean;
}

function buildDatabase(c: Scenario): Database {
  const clinic: Row = {
    id: AGENT_CLINIC,
    organization_id: ORG,
    config: { sentiment_threshold: THRESHOLD_CLINIC },
    kind: "rag_bot",
    is_active: true,
    is_default: true,
    priority: 0,
    created_at: "2026-01-01T00:00:00.000Z",
    published_version_id: c.somenteLegado === true ? null : VERSION_CLINIC,
    archived_at: null,
    paused_at: c.todosPausados === true ? "2026-09-25T17:21:17.840Z" : null,
  };
  const technical: Row = {
    id: AGENT_TECHNICAL,
    organization_id: ORG,
    config: { sentiment_threshold: THRESHOLD_TECHNICAL },
    kind: "mcp_agent",
    is_active: true,
    is_default: false,
    priority: 0,
    created_at: "2026-06-01T00:00:00.000Z",
    published_version_id: VERSION_TECHNICAL,
    archived_at: null,
    paused_at: c.todosPausados === true ? "2026-09-25T17:21:17.840Z" : null,
  };

  return {
    messages: [
      {
        id: MSG,
        organization_id: ORG,
        conversation_id: CONV,
        body: "meu aparelho voltou com o mesmo defeito",
        direction: "inbound",
        metadata: {},
      },
    ],
    conversations: [
      {
        id: CONV,
        organization_id: ORG,
        channel_session_id: c.sessaoDaConversa,
        active_ai_agent_id: c.agenteGrudado ?? null,


        organizations: { status: "active" },
      },
    ],
    ai_agents: c.somenteLegado === true ? [clinic] : [clinic, technical],
    ai_agent_versions: [
      {
        id: VERSION_CLINIC,
        organization_id: ORG,
        agent_id: AGENT_CLINIC,
        channel_session_id: SESSION_CLINIC,
        status: "published",
      },
      {
        id: VERSION_TECHNICAL,
        organization_id: ORG,
        agent_id: AGENT_TECHNICAL,
        channel_session_id: SESSION_TECHNICAL,
        status: "published",
      },
    ],
  };
}

const event = {
  id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  organization_id: ORG,
  entity_id: MSG,
  payload: { message_id: MSG, conversation_id: CONV },
} as unknown as EventRow;


async function run(c: Scenario): Promise<{
  alertas: Row[];
  limiarDoAlerta: number | null;
  agenteDoCusto: string | null;
}> {
  const rpcs: Row[] = [];
  vi.mocked(createAdminClient).mockReturnValue(
    doAdmin(buildDatabase(c), rpcs) as unknown as ReturnType<typeof createAdminClient>,
  );

  const result = await processSentiment(event);
  expect(result.skipped, `o worker desistiu: ${result.reason ?? "-"}`).toBe(false);

  const alerts = rpcs.filter((r) => r["p_event_type"] === "ai.sentiment_alert");
  const meta = alerts[0]?.["p_metadata"] as { threshold?: number } | undefined;
  const callsOfLog = vi.mocked(logInvocation).mock.calls;
  const last = callsOfLog[callsOfLog.length - 1]?.[0];

  return {
    alertas: alerts,
    limiarDoAlerta: meta?.threshold ?? null,
    agenteDoCusto: last?.agent_id ?? null,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(resolverModeloDoPonto).mockResolvedValue({
    model: "modelo-dublê",
    modelId: "anthropic/claude-haiku-4-5",
  } as unknown as Awaited<ReturnType<typeof resolverModeloDoPonto>>);
  vi.mocked(generateObject).mockResolvedValue({
    object: { sentiment_score: NOTE, reasoning_short: "cliente reclamando de recorrência" },
    usage: { inputTokens: 10, outputTokens: 5 },
  } as unknown as Awaited<ReturnType<typeof generateObject>>);
});

describe("feeling threshold — the conversational agent is in charge (#486)", () => {
  it("the scenario knows how to distinguish the two thresholds (positive control)", () => {


    expect(THRESHOLD_TECHNICAL).toBeLessThan(NOTE);
    expect(THRESHOLD_CLINIC).toBeGreaterThan(NOTE);
    expect(THRESHOLD_PATTERN).toBeLessThan(NOTE);
  });

  it("conversation on the help desk number uses HER threshold, not that of the most senior agent", async () => {
    const r = await run({ sessaoDaConversa: SESSION_TECHNICAL });

    expect(
      r.alertas,
      `escalou uma conversa de assistência técnica com nota ${NOTE}: o limiar que valeu foi ${r.limiarDoAlerta} (o do agente da clínica), não o ${THRESHOLD_TECHNICAL} configurado no agente que atende este número`,
    ).toHaveLength(0);
    expect(
      r.agenteDoCusto,
      "o custo da classificação foi atribuído ao agente errado na tela de consumo de IA",
    ).toBe(AGENT_TECHNICAL);
  });

  it("Conversation on the clinic number keeps escalating through the clinic threshold", async () => {


    const r = await run({ sessaoDaConversa: SESSION_CLINIC });

    expect(r.alertas, "a clínica deixou de ser avisada de um cliente insatisfeito").toHaveLength(1);
    expect(r.limiarDoAlerta).toBe(THRESHOLD_CLINIC);
    expect(r.agenteDoCusto).toBe(AGENT_CLINIC);
  });

  it("router stickiness wins the session — the agent already answering the conversation is the owner of the threshold", async () => {


    const r = await run({
      sessaoDaConversa: SESSION_CLINIC,
      agenteGrudado: AGENT_TECHNICAL,
    });

    expect(
      r.alertas,
      `o limiar em vigor foi ${r.limiarDoAlerta}, e quem atende esta conversa é o agente da técnica (${THRESHOLD_TECHNICAL})`,
    ).toHaveLength(0);
    expect(r.agenteDoCusto).toBe(AGENT_TECHNICAL);
  });

  it("organization of a legacy agent only continues using its threshold", async () => {
    const r = await run({ sessaoDaConversa: SESSION_ORPHAN, somenteLegado: true });

    expect(r.alertas, "a única configuração de limiar da org deixou de valer").toHaveLength(1);
    expect(r.limiarDoAlerta).toBe(THRESHOLD_CLINIC);
    expect(r.agenteDoCusto).toBe(AGENT_CLINIC);
  });

  it("conversation that doesn't resolve any agent falls into the product's standard, never into the neighbor's", async () => {
    const r = await run({ sessaoDaConversa: SESSION_ORPHAN });

    expect(
      r.alertas,
      `escalou pelo limiar ${r.limiarDoAlerta}, que é do agente da clínica — um agente que não tem nada a ver com esta conversa`,
    ).toHaveLength(0);
    expect(
      r.agenteDoCusto,
      "atribuiu o custo a um agente que não atende esta conversa",
    ).toBeNull();
  });
});

describe("without any agent in the air, the feeling doesn't work", () => {
  it("agents paused: does not classify, does not charge and does not trigger the 'no attendant' warning", async () => {
    const rpcs: Row[] = [];
    vi.mocked(createAdminClient).mockReturnValue(
      doAdmin(buildDatabase({ sessaoDaConversa: SESSION_CLINIC, todosPausados: true }), rpcs) as unknown as ReturnType<
        typeof createAdminClient
      >,
    );

    const result = await processSentiment(event);

    expect(result).toMatchObject({ skipped: true, reason: "nenhum_agente_no_ar" });
    expect(generateObject).not.toHaveBeenCalled();
    expect(rpcs.filter((r) => r["p_event_type"] === "ai.sentiment_alert")).toHaveLength(0);
  });
});
