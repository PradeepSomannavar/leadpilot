import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const envMock: Record<string, string> = {
  ANTHROPIC_API_KEY: "sk-ant-teste",
  AI_GATEWAY_API_KEY: "",
  AI_GATEWAY_BASE_URL: "",
  OPENROUTER_API_KEY: "",
  OPENROUTER_BASE_URL: "",
  OPENAI_API_KEY: "",
};
vi.mock("@/lib/env", () => ({
  get env() {
    return envMock;
  },
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { processMessageReceived } from "@/workers/ai-response-worker";
import { createAdminClient } from "@/lib/supabase/admin";
import type { EventRow } from "@/lib/event-log/dispatcher";

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const CONV_ID = "44444444-4444-4444-8444-444444444444";
const MSG_ID = "55555555-5555-4555-8555-555555555555";
const CONTACT_ID = "66666666-6666-4666-8666-666666666666";
const SERVICE = { organization_id: ORG_ID, contact_id: CONTACT_ID, conversation_id: CONV_ID,
  service_revision: 1, demanda_id: null, demanda_revision: null, status: "open", demanda_fechada_em: null };
const AGENT_ID = "88888888-8888-4888-8888-888888888888";
const VERSION_ID = "99999999-9999-4999-8999-999999999999";


const INBOUND_BODY = "bom dia, qual o prazo de entrega?";


interface AgentInDatabase {
  kind: string;
  is_active: boolean;
  published_version_id: string | null;
  archived_at: string | null;
}

function makeAdminStub(agent: AgentInDatabase) {
  const from = (table: string) => {
    const single: Record<string, unknown> | null =
      table === "conversations"
        ? {
            id: CONV_ID,
            organization_id: ORG_ID,
            contact_id: CONTACT_ID,
            channel_session_id: "77777777-7777-4777-8777-777777777777",
            last_inbound_at: new Date().toISOString(),
            bot_silenced_until: null,
            last_handoff_at: null,
            assignee_kind: "ai",
            organizations: { status: "active" },
            contacts: {
              id: CONTACT_ID,
              display_name: null,
              locale: "pt-BR",
              is_blocked: false,
              force_human: false,
            },
          }
        : table === "messages"
          ? { ...SERVICE, id: MSG_ID, body: INBOUND_BODY, direction: "inbound", organization_id: ORG_ID }
          : table === "ai_agents"
            ? {
                id: AGENT_ID,
                organization_id: ORG_ID,
                model: "anthropic/claude-sonnet-4-6",
                system_prompt: "Você é um atendente.",
                config: {},
                guardrails: {},
                active_kb_version_id: VERSION_ID,
                is_active: agent.is_active,
                is_default: true,
                kind: agent.kind,
                published_version_id: agent.published_version_id,
                archived_at: agent.archived_at,
              }
            : null;

    let queryOfPublished = false;
    let filtersNotArchived = false;
    let filtersActive = false;
    const filtersOfAgent: string[] = [];

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const terminais: any = {
      maybeSingle: () => {
        if (table !== "ai_agents") return Promise.resolve({ data: single, error: null });
        if (queryOfPublished) {
          const published = agent.published_version_id !== null && agent.archived_at === null;
          return Promise.resolve({ data: published ? { id: AGENT_ID } : null, error: null });
        }
        return Promise.resolve({ data: rowsOfAgent()[0] ?? null, error: null });
      },
      single: () => Promise.resolve({ data: single, error: null }),
      insert: (row: Record<string, unknown>) => {
        inserted.push({ table, row });
        return {
          select: () => ({
            single: () =>
              Promise.resolve({ data: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }, error: null }),
          }),
          then: (resolves: (v: unknown) => unknown) =>
            Promise.resolve({ data: null, error: null }).then(resolves),
        };
      },
      then: (resolves: (v: unknown) => unknown) =>
        Promise.resolve({
          data:
            table === "messages"
              ? [
                  {
                    ...SERVICE,
              id: MSG_ID,
                    body: INBOUND_BODY,
                    direction: "inbound",
                    created_at: new Date().toISOString(),
                  },
                ]
              : table === "ai_agents"
                ? rowsOfAgent()
                : [],
          error: null,
        }).then(resolves),
    };

    function rowsOfAgent(): Array<Record<string, unknown>> {
      if (single === null) return [];
      if (filtersActive && agent.is_active !== true) return [];
      if (filtersNotArchived && agent.archived_at !== null) return [];
      return [single];
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = new Proxy(terminais, {
      get: (target, prop) =>
        prop in target
          ? target[prop as keyof typeof target]
          : (...args: unknown[]) => {
              if (table === "ai_agents") {
                if (prop === "not" && args[0] === "published_version_id") queryOfPublished = true;
                if (prop === "is" && args[0] === "archived_at") filtersNotArchived = true;
                if (prop === "eq" && args[0] === "is_active") filtersActive = true;
                if (typeof args[0] === "string") filtersOfAgent.push(`${String(prop)}:${args[0]}`);
              }
              return chain;
            },
    });
    return chain;
  };

  const inserted: Array<{ table: string; row: Record<string, unknown> }> = [];
  const rpc = (name: string) => Promise.resolve({ data: name === "fn_service_boundary" ? SERVICE : [], error: null });
  return { stub: { from, rpc }, inserted };
}

const eventRow = {
  organization_id: ORG_ID,
  entity_id: MSG_ID,
  payload: { message_id: MSG_ID, conversation_id: CONV_ID },
} as unknown as EventRow;

let fetchOriginal: typeof globalThis.fetch;
let destinations: string[];

function arm(agent: AgentInDatabase) {
  const { stub, inserted } = makeAdminStub(agent);
  vi.mocked(createAdminClient).mockReturnValue(stub as unknown as ReturnType<typeof createAdminClient>);
  return inserted;
}

beforeEach(() => {
  vi.clearAllMocks();
  destinations = [];
  fetchOriginal = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" || input instanceof URL ? String(input) : input.url;
    destinations.push(new URL(url).host);
    return new Response(
      JSON.stringify({
        id: "msg_stub",
        type: "message",
        role: "assistant",
        model: "claude-sonnet-4-6",
        content: [{ type: "text", text: "Nosso prazo é de 3 dias úteis." }],
        stop_reason: "end_turn",
        usage: { input_tokens: 10, output_tokens: 8 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof globalThis.fetch;
});

afterEach(() => {
  globalThis.fetch = fetchOriginal;
});

describe("legacy worker — what the screen calls Draft/Archived is unresponsive", () => {
  it("mcp_agent PAUSED (no published version) does not talk to the client", async () => {


    arm({ kind: "mcp_agent", is_active: true, published_version_id: null, archived_at: null });

    const result = await processMessageReceived(eventRow);

    expect(
      destinations,
      `o worker chamou o provider por um agente PAUSADO (destinos: ${destinations.join(", ") || "nenhum"})`,
    ).toEqual([]);
    expect(result.status).not.toBe("sent_to_dispatch");
  });

  it("mcp_agent ARCHIVED not talking to client, even with is_active standing", async () => {


    arm({
      kind: "mcp_agent",
      is_active: true,
      published_version_id: null,
      archived_at: "2026-08-01T00:00:00.000Z",
    });

    const result = await processMessageReceived(eventRow);

    expect(destinations, "o worker respondeu por um agente ARQUIVADO").toEqual([]);
    expect(result.status).not.toBe("sent_to_dispatch");
  });

  it("Active rag_bot without version requires recovery and does not call the retired engine", async () => {
    arm({kind:"rag_bot",is_active:true,published_version_id:null,archived_at:null});
    const result=await processMessageReceived(eventRow);
    expect(destinations).toEqual([]);
    expect(result).toMatchObject({status:"skipped",reason:"agent_inactive_or_missing"});
  });

  it("rag_bot DISABLED does not talk to the client", async () => {
    arm({ kind: "rag_bot", is_active: false, published_version_id: null, archived_at: null });

    const result = await processMessageReceived(eventRow);

    expect(destinations).toEqual([]);
    expect(result.status).not.toBe("sent_to_dispatch");
  });
});
