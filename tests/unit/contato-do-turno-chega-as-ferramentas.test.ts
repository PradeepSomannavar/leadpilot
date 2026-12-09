import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const pickToolsFromMcp = vi.fn((input: Record<string, unknown>): Record<string, unknown> => {
  throw new Error("parou_na_montagem");
});

const loadServerMcpExternoShift = vi.fn(async (...args: unknown[]) => null);

vi.mock("@/lib/ai/runtime/tools", () => ({ pickToolsFromMcp }));
vi.mock("@/lib/ai/runtime/mcp_token", () => ({
  mintEphemeralToken: vi.fn(async () => ({ id: "tok-1" })),
  revokeEphemeralToken: vi.fn(async () => {}),
}));
vi.mock("@/lib/installation/modulos", () => ({ enabledModules: vi.fn(async () => []) }));
vi.mock("@/lib/organization/capacidades", () => ({ organizationCapabilities: vi.fn(async () => []) }));
vi.mock("@/lib/customer-service/fronteira-server", () => ({
  currentExecutionJob: () => undefined,
  currentExecutionBoundary: () => undefined,
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/ai/credentials", () => ({
  CredentialUnavailableError: class extends Error {},
  loadCredential: vi.fn(async () => ({ apiKey: "chave", baseUrl: null })),
}));
vi.mock("@/lib/mcp/servidor-externo/carregar", () => ({ loadTurnExternalMcpServer: loadServerMcpExternoShift }));
const finalizeRun = vi.fn(async (args: Record<string, unknown>) => {});
vi.mock("@/lib/ai/runtime/finalize", () => ({ finalizeRun, sendFinalResponse: vi.fn() }));

let rows: Record<string, unknown> = {};
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const chain: Record<string, unknown> = {
        select: () => chain,
        update: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({ data: rows[table] ?? null, error: null }),
        then: (ok: (v: unknown) => unknown) => ok({ error: null }),
      };
      return chain;
    },
    rpc: async () => ({ error: null }),
  }),
}));

const CONTACT = "11111111-1111-4111-8111-111111111111";
const OWNER_OF_CONVERSATION = "22222222-2222-4222-8222-222222222222";

function delivered(): Record<string, unknown> {
  expect(pickToolsFromMcp).toHaveBeenCalledTimes(1);
  return pickToolsFromMcp.mock.calls[0]![0];
}

beforeEach(() => {
  pickToolsFromMcp.mockClear();
  loadServerMcpExternoShift.mockClear();
  finalizeRun.mockClear();
});


function optionsOfLoad() {
  expect(loadServerMcpExternoShift, "o servidor externo nem foi consultado").toHaveBeenCalled();
  return loadServerMcpExternoShift.mock.calls.at(-1)![3] as Record<string, unknown> | undefined;
}

function toolIdsOfLoad() {
  expect(loadServerMcpExternoShift, "o servidor externo nem foi consultado").toHaveBeenCalled();
  return loadServerMcpExternoShift.mock.calls.at(-1)![2];
}

describe("engine: buildMcpTurnTools passes on the turn contact", () => {
  async function build(contactId: string | null, mcpExternoInService?: boolean) {
    pickToolsFromMcp.mockImplementationOnce(() => ({}));
    const { buildMcpTurnTools } = await import("@/lib/agent-engine/edge/crm/mcp-tools");
    await buildMcpTurnTools(
      { supabase: {} as never },
      { organizationId: "org-1", jobId: "job-1", contactId, conversationId: "conv-1" },
      {
        agentId: "agente-1",
        toolIds: ["crm_query_external_data"],
        pipelineIds: [],
        ...(mcpExternoInService !== undefined ? { mcpExternoNoAtendimento: mcpExternoInService } : {}),
      } as never,
      { warn: vi.fn() } as never,
    );
    return delivered();
  }

  it("shift with customer: the contact arrives as shiftcontact", async () => {
    expect((await build(CONTACT)).contatoDoTurno).toBe(CONTACT);
  });



  it.each([undefined, false])(
    "shift with customer, agent option %s: the load receives ONLY the contact and does not carry anything (item 8)",
    async (option) => {
      await build(CONTACT, option);
      expect(optionsOfLoad()).toEqual({ contatoDoTurno: CONTACT });
    },
  );

  it("shift with customer and option ON: the load receives the contact, the option and the conversation", async () => {
    await build(CONTACT, true);
    expect(optionsOfLoad()).toEqual({ contatoDoTurno: CONTACT, noAtendimento: true, conversaDoTurno: "conv-1" });
  });

  it("test without a client: nothing is invented, not even contact with the external load", async () => {
    expect(await build(null)).not.toHaveProperty("contatoDoTurno");
    expect(optionsOfLoad()).toEqual({});
  });

  it("test without client with the option turned on: continues with nothing in the load (shift without contact unchanged)", async () => {
    await build(null, true);
    expect(optionsOfLoad()).toEqual({});
  });

  it("the load receives the tool_ids from the agent — it is he who decides whether to open the network (item 7)", async () => {
    await build(null);
    expect(toolIdsOfLoad()).toEqual(["crm_query_external_data"]);
  });
});

describe("old runtime: runAgent forwards shift contact", () => {


  beforeAll(async () => {
    await import("@/lib/ai/runtime/agent");
  }, 120_000);

  async function runLocal(
    run: { contact_id: string | null; conversation_id: string | null },
    conversation?: unknown,
    configDoAgent?: unknown,
  ) {
    rows = {
      ai_agent_runs: {
        id: "run-1",
        organization_id: "org-1",
        agent_id: "agente-1",
        agent_version_id: "versao-1",
        channel_session_id: null,
        inbound_message_id: null,
        status: "pending",
        is_dry_run: true,
        ...run,
      },
      ai_agent_versions: {
        id: "versao-1",
        organization_id: "org-1",
        agent_id: "agente-1",
        system_prompt: "x",
        provider: "anthropic",
        model: "claude",
        credential_id: "cred-1",
        tool_ids: ["crm_query_external_data"],
        handoff_keywords: [],
        handoff_tool_enabled: false,
      },
      ai_agents: {
        id: "agente-1",
        organization_id: "org-1",
        created_by: null,
        ...(configDoAgent !== undefined ? { config: configDoAgent } : {}),
      },
      ...(conversation !== undefined ? { conversations: conversation } : {}),
    };
    const { runAgent } = await import("@/lib/ai/runtime/agent");
    return runAgent({ runId: "run-1", override: { sampleMessage: "oi" } });
  }

  it("the run line contact arrives as Shiftcontact", async () => {
    await runLocal({ contact_id: CONTACT, conversation_id: "conv-1" });
    expect(delivered().contatoDoTurno).toBe(CONTACT);
  });


  it.each([
    ["sem config", undefined],
    ["config null", null],
    ["opção false", { mcp_externo_no_atendimento: false }],
    ["opção 'true' em texto", { mcp_externo_no_atendimento: "true" }],
    ["opção 1", { mcp_externo_no_atendimento: 1 }],
  ])("conversation shift without the agent's option (%s): the load receives ONLY the contact (item 8)", async (c, config) => {
    await runLocal({ contact_id: CONTACT, conversation_id: "conv-1" }, undefined, config);
    expect(optionsOfLoad()).toEqual({ contatoDoTurno: CONTACT });
  });

  it("talk shift with option ON: the payload receives the contact, the option and the conversation", async () => {
    await runLocal({ contact_id: CONTACT, conversation_id: "conv-1" }, undefined, { mcp_externo_no_atendimento: true });
    expect(optionsOfLoad()).toEqual({ contatoDoTurno: CONTACT, noAtendimento: true, conversaDoTurno: "conv-1" });
  });

  it("contactless line: the owner of the conversation counts", async () => {
    await runLocal({ contact_id: null, conversation_id: "conv-1" }, { contact_id: OWNER_OF_CONVERSATION });
    expect(delivered().contatoDoTurno).toBe(OWNER_OF_CONVERSATION);
  });

  it("conversation without any contact: the shift does not run and no tools are assembled", async () => {
    const r = await runLocal({ contact_id: null, conversation_id: "conv-1" }, { contact_id: null });
    expect(r.status).toBe("failed");
    expect(r.error_code).toBe("turn_without_contact");
    expect(pickToolsFromMcp).not.toHaveBeenCalled();
  });

  it("control: rehearsal without conversation assembles without contactDoTurno", async () => {
    await runLocal({ contact_id: null, conversation_id: null });
    expect(delivered()).not.toHaveProperty("contatoDoTurno");
    expect(optionsOfLoad()).toEqual({});
  });

  it("the load receives the tool_ids of the version — this is what decides whether to open the network (item 7)", async () => {
    await runLocal({ contact_id: null, conversation_id: null });
    expect(toolIdsOfLoad()).toEqual(["crm_query_external_data"]);
  });
});
