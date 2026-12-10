import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const montagens: Array<{ apiKey?: string; baseURL?: string }> = [];
vi.mock("@ai-sdk/openai", () => ({
  createOpenAI: (options: { apiKey?: string; baseURL?: string }) => {
    montagens.push({ apiKey: options.apiKey, baseURL: options.baseURL });
    return () => {
      throw new Error("parou_no_modelo");
    };
  },
}));

const readLogin = vi.fn(async (): Promise<unknown> => null);
vi.mock("@/lib/ai/credentials/login-codex", () => ({
  readCodexLoginRenewingIfDue: readLogin,
}));

vi.mock("@/lib/ai/runtime/tools", () => ({ pickToolsFromMcp: vi.fn(() => ({})) }));
vi.mock("@/lib/ai/runtime/mcp_token", () => ({
  mintEphemeralToken: vi.fn(async () => ({ id: "tok-1" })),
  revokeEphemeralToken: vi.fn(async () => {}),
}));
vi.mock("@/lib/installation/modules", () => ({ enabledModules: vi.fn(async () => []) }));
vi.mock("@/lib/organization/capabilities", () => ({ organizationCapabilities: vi.fn(async () => []) }));
vi.mock("@/lib/customer-service/fronteira-server", () => ({
  currentExecutionJob: () => undefined,
  currentExecutionBoundary: () => undefined,
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/ai/credentials", () => ({
  CredentialUnavailableError: class extends Error {},
  loadCredential: vi.fn(async () => ({ apiKey: "sk-reserva-da-empresa", baseUrl: null })),
}));
vi.mock("@/lib/ai/runtime/finalize", () => ({ finalizeRun: vi.fn(async () => {}), sendFinalResponse: vi.fn() }));

let rows: Record<string, unknown> = {};
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const chain: Record<string, unknown> = {
        select: () => chain,
        update: () => chain,
        eq: () => chain,
        not: () => chain,
        order: () => chain,
        limit: () => chain,
        maybeSingle: async () => ({ data: rows[table] ?? null, error: null }),
        then: (ok: (v: unknown) => unknown) => ok({ error: null }),
      };
      return chain;
    },
    rpc: async () => ({ error: null }),
  }),
}));

beforeAll(async () => {
  await import("@/lib/ai/runtime/agent");
}, 120_000);

beforeEach(() => {
  montagens.length = 0;
  readLogin.mockReset();
  readLogin.mockImplementation(async () => null);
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
      contact_id: "11111111-1111-4111-8111-111111111111",
      conversation_id: "conv-1",
    },
    ai_agent_versions: {
      id: "versao-1",
      organization_id: "org-1",
      agent_id: "agente-1",
      system_prompt: "x",
      provider: "openai-assinatura",
      model: "gpt-5",
      credential_id: null,
      tool_ids: [],
      handoff_keywords: [],
      handoff_tool_enabled: false,
    },
    ai_agents: { id: "agente-1", organization_id: "org-1", created_by: null },

    ai_provider_credentials: { id: "cred-openai" },
  };
});

async function run() {
  const { runAgent } = await import("@/lib/ai/runtime/agent");
  await runAgent({ runId: "run-1", override: { sampleMessage: "oi" } });
}

describe("runAgent: the subscription reservation speaks through the reservation provider", () => {
  it("without usable login, the company's openai key goes to the OpenAI endpoint, not the Codex one", async () => {
    await run();
    expect(montagens).toHaveLength(1);
    expect(montagens[0]!.apiKey).toBe("sk-reserva-da-empresa");
    expect(montagens[0]!.baseURL, "chave de API mandada ao endpoint do Codex").toBeUndefined();
  });

  it("control: with usable login, the access_token goes to the Codex endpoint", async () => {
    readLogin.mockImplementation(async () => ({ access_token: "at-da-assinatura", refresh_token: "rt", expires_at: null }));
    await run();
    expect(montagens).toHaveLength(1);
    expect(montagens[0]!.apiKey).toBe("at-da-assinatura");
    expect(montagens[0]!.baseURL).toContain("api.openai.com/v1");
  });
});
