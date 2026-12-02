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

import { resolverModeloDoPonto } from "@/lib/ai/gateway-binding";
import type { EventRow } from "@/lib/event-log/dispatcher";
import { createAdminClient } from "@/lib/supabase/admin";
import { processSentiment } from "@/workers/ai-sentiment-worker";

const ORG = "11111111-1111-4111-8111-111111111111";
const MSG = "22222222-2222-4222-8222-222222222222";
const CONV = "33333333-3333-4333-8333-333333333333";
const SESSION = "44444444-4444-4444-8444-444444444444";
const AGENT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const VERSION = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";


const NOTE_IRRITADA = 0.1;

type Row = Record<string, unknown>;


function doAdmin(database: Record<string, Row[]>, read: string[], rpcs: Row[]) {
  const from = (table: string) => {
    read.push(table);
    const filters: Array<(l: Row) => boolean> = [];
    const rows = () => (database[table] ?? []).filter((l) => filters.every((f) => f(l)));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = new Proxy(
      {},
      {
        get: (target, prop: string) => {
          if (prop === "maybeSingle" || prop === "single") {
            return () => Promise.resolve({ data: rows()[0] ?? null, error: null });
          }
          if (prop === "then") {
            return (ok: (v: unknown) => unknown, failure?: (e: unknown) => unknown) =>
              Promise.resolve({ data: rows(), error: null }).then(ok, failure);
          }
          return (...args: unknown[]) => {
            if (prop === "eq") filters.push((l) => l[args[0] as string] === args[1]);
            if (prop === "is") filters.push((l) => (l[args[0] as string] ?? null) === args[1]);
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
  conversa?: Row;
  corpo?: string;
}

function buildDatabase(c: Scenario): Record<string, Row[]> {
  return {
    organizations: [{ id: ORG, settings: {}, locale: "pt-BR" }],
    messages: [
      {
        id: MSG,
        organization_id: ORG,
        conversation_id: CONV,
        body: c.corpo ?? "já é a terceira vez que eu peço isso",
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
        contact_id: "55555555-5555-4555-8555-555555555555",
        is_group: false,
        assignee_kind: "ai",
        bot_silenced_until: null,

        organizations: { status: "active" },
        contacts: { force_human: false, ai_authorized_at: null, phone_number: null },
        channel_sessions: { metadata: {} },
        ...c.conversa,
      },
    ],
    ai_agents: [
      {
        id: AGENT,
        organization_id: ORG,
        config: {},
        kind: "mcp_agent",
        is_active: true,
        priority: 0,
        created_at: "2026-01-01T00:00:00.000Z",
        published_version_id: VERSION,
        archived_at: null,
        paused_at: null,
      },
    ],
    ai_agent_versions: [
      { id: VERSION, organization_id: ORG, agent_id: AGENT, channel_session_id: SESSION, status: "published" },
    ],
  };
}

const event = {
  id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  organization_id: ORG,
  entity_id: MSG,
  payload: { message_id: MSG, conversation_id: CONV },
} as unknown as EventRow;

async function run(c: Scenario) {
  const read: string[] = [];
  const rpcs: Row[] = [];
  vi.mocked(createAdminClient).mockReturnValue(
    doAdmin(buildDatabase(c), read, rpcs) as unknown as ReturnType<typeof createAdminClient>,
  );
  const result = await processSentiment(event);
  return {
    resultado: result,
    lidas: read,
    alertas: rpcs.filter((r) => r["p_event_type"] === "ai.sentiment_alert"),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(resolverModeloDoPonto).mockResolvedValue({
    model: "modelo-dublê",
    modelId: "anthropic/claude-haiku-4-5",
  } as unknown as Awaited<ReturnType<typeof resolverModeloDoPonto>>);
  vi.mocked(generateObject).mockResolvedValue({
    object: { sentiment_score: NOTE_IRRITADA, reasoning_short: "cliente irritado" },
    usage: { inputTokens: 10, outputTokens: 5 },
  } as unknown as Awaited<ReturnType<typeof generateObject>>);
});

describe("sentiment — only measures when the alert would take effect", () => {
  it("eligible conversation continues measuring and triggering the alert (positive control)", async () => {
    const r = await run({});
    expect(r.resultado).toMatchObject({ skipped: false, sentiment_score: NOTE_IRRITADA });
    expect(generateObject).toHaveBeenCalledTimes(1);
    expect(r.alertas, "o cliente irritado deixou de chamar uma pessoa").toHaveLength(1);
  });

  it.each([
    [
      "canal desativado pelo operador",
      { channel_sessions: { metadata: { disabled: true } } },
      "canal_desativado",
    ],
    ["uma pessoa no comando da conversa", { assignee_kind: "user" }, "conversa_de_humano"],
    ["conversa silenciada", { bot_silenced_until: "2999-01-01T00:00:00.000Z" }, "conversa_silenciada"],
    [
      "contato passado para uma pessoa",
      { contacts: { force_human: true, ai_authorized_at: null, phone_number: null } },
      "force_human",
    ],
  ])("%s: does not call the model, nor the resolver, nor read the agents", async (caseValue, conversation, reason) => {
    const r = await run({ conversa: conversation });

    expect(r.resultado).toEqual({ skipped: true, reason: `nao_elegivel_para_ia:${reason}` });
    expect(generateObject, "pagou o modelo por um alerta que o handoff recusaria").not.toHaveBeenCalled();
    expect(resolverModeloDoPonto).not.toHaveBeenCalled();
    expect(r.lidas).not.toContain("ai_agents");
    expect(r.alertas).toHaveLength(0);
  });

  it("message without text skips before solving the model", async () => {
    const r = await run({ corpo: "   " });
    expect(r.resultado).toEqual({ skipped: true, reason: "empty_body" });
    expect(resolverModeloDoPonto, "três leituras e uma decifragem antes de uma guarda que não precisa delas").not.toHaveBeenCalled();
  });
});
