import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";
import { testAgentVersion } from "@/lib/agent-engine/agent/sandbox";
import { newPreviewResult } from "@/lib/agent-engine/agent/preview";
import { requestTurnDeps } from "@/lib/agent-engine/agent/request-deps";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { logger } from "@/lib/logger";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/api/auth-dual", () => ({
  resolveAuthDual: vi.fn(async () => ({
    ok: true,
    organizationId: "22222222-2222-4222-8222-222222222222",
    actor: { type: "user", id: "11111111-1111-4111-8111-111111111111" },
    supabase: {},
    idioma: "en",
    via: "session",
  })),
  tetoDeEscritaDoToken: vi.fn(async () => null),
}));
vi.mock("@/lib/agent-engine/agent/sandbox", () => ({
  // Each case's error is injected per test (`mockRejectedValueOnce`); the
  // default is today's, so the base case stays the same.
  testAgentVersion: vi.fn(),
}));
vi.mock("@/lib/agent-engine/agent/request-deps", () => ({ requestTurnDeps: vi.fn() }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: vi.fn() }));

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";
const AGENT = "33333333-3333-4333-8333-333333333333";
const VERSION = "44444444-4444-4444-8444-444444444444";

function stubAdmin(updates: Record<string, unknown>[], selects: string[] = []) {
  return {
    from: (table: string) => {
      if (table === "ai_agent_versions") {
        return {
          select: (columns: string) => {
            selects.push(columns);
            return {
              eq: () => ({
                eq: () => ({
                  eq: () => ({
                    maybeSingle: async () => ({
                      data: {
                        id: VERSION,
                        agent_id: AGENT,
                        organization_id: ORG,
                        system_prompt: "oi",
                        provider: "anthropic",
                        model: "claude-sonnet-4-6",
                        channel_session_id: null,
                        max_steps: 3,
                        token_budget: 1000,
                        cost_budget_cents: 100,
                        tool_ids: [],
                        knowledge_source_ids: ["55555555-5555-4555-8555-555555555555"],
                      },
                      error: null,
                    }),
                  }),
                }),
              }),
            };
          },
        };
      }
      // ai_agent_runs
      return {
        insert: () => ({
          select: () => ({ single: async () => ({ data: { id: "run-1" }, error: null }) }),
        }),
        update: (payload: Record<string, unknown>) => {
          updates.push(payload);
          const chain = {
            eq: () => chain,
            then: (ok: (value: { error: null }) => unknown) =>
              Promise.resolve({ error: null }).then(ok),
          };
          return chain;
        },
      };
    },
  };
}

describe("POST .../versions/:vid/test — shared core", () => {
  const updates: Record<string, unknown>[] = [];
  const versionSelects: string[] = [];
  const requestPool = { query: vi.fn() };
  const turnDeps = {};

  beforeEach(() => {
    updates.length = 0;
    versionSelects.length = 0;
    const user: AuthUser = {
      id: USER,
      email: "a@example.com",
      full_name: null,
      avatar_url: null,
      is_platform_admin: false,
      idioma: "en" as const,
      organizations: [{ organization_id: ORG, organization_name: "Org", role: "admin" }],
    };
    vi.mocked(requireRole).mockImplementation(async (min: Role) =>
      ROLE_RANK["admin"] >= ROLE_RANK[min]
        ? { ok: true, user, org: { orgId: ORG, name: "Org", role: "admin" } }
        : ({ ok: false, response: null } as never),
    );
    vi.mocked(createAdminClient).mockReturnValue(stubAdmin(updates, versionSelects) as never);
    vi.mocked(getRequestPool).mockReturnValue(requestPool as never);
    vi.mocked(requestTurnDeps).mockReturnValue(turnDeps as never);
    // The base case (an error that does not classify) stays as before.
    vi.mocked(testAgentVersion).mockRejectedValue(new Error("AI_GATEWAY_API_KEY ausente"));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("sample_tags reaches the engine already normalized (spec 27, slice 3)", async () => {
    const { POST } = await import("./route");
    const req = new NextRequest("http://localhost/x", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sample_message: "oi", sample_tags: [" Estetica ", "estetica", "VIP"] }),
    });

    await POST(req, { params: Promise.resolve({ id: AGENT, vid: VERSION }) });

    expect(testAgentVersion).toHaveBeenCalledWith(
      requestPool,
      turnDeps,
      expect.objectContaining({ sampleTags: ["estetica", "vip"] }),
    );
  });

  it("#4424: the conversation history reaches the engine, with the new message separate", async () => {
    const { POST } = await import("./route");
    const req = new NextRequest("http://localhost/x", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sample_message: "e o prazo?",
        history: [
          { direction: "inbound", body: "quanto custa?" },
          { direction: "outbound", body: "R$ 600." },
        ],
      }),
    });

    await POST(req, { params: Promise.resolve({ id: AGENT, vid: VERSION }) });

    expect(testAgentVersion).toHaveBeenCalledWith(
      requestPool,
      turnDeps,
      expect.objectContaining({
        sampleMessage: "e o prazo?",
        history: [
          { direction: "inbound", body: "quanto custa?" },
          { direction: "outbound", body: "R$ 600." },
        ],
      }),
    );
  });

  it("#4424: history over 30 messages is rejected with 400 and a readable message", async () => {
    vi.mocked(testAgentVersion).mockClear();
    const { POST } = await import("./route");
    const req = new NextRequest("http://localhost/x", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sample_message: "oi",
        history: Array.from({ length: 31 }, (_, i) => ({
          direction: i % 2 === 0 ? "inbound" : "outbound",
          body: `mensagem ${i}`,
        })),
      }),
    });

    const res = await POST(req, { params: Promise.resolve({ id: AGENT, vid: VERSION }) });
    const body = (await res.json()) as { error?: { code?: string; message?: string } };

    expect(res.status).toBe(400);
    expect(body.error?.code).toBe("invalid_request");
    expect(body.error?.message).toContain("up to 30 messages and 20,000 characters.");
    expect(body.error?.message).toContain("up to 30 messages and 20,000 characters.");
    // The limit is measured BEFORE opening a run or calling the engine: nothing was spent.
    expect(testAgentVersion).not.toHaveBeenCalled();
  });

  it("#4424: history over 20,000 characters is rejected with 400", async () => {
    vi.mocked(testAgentVersion).mockClear();
    const { POST } = await import("./route");
    const req = new NextRequest("http://localhost/x", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sample_message: "oi",
        // 6 messages within the per-message cap (4,000), but 24,000 in total.
        history: Array.from({ length: 6 }, () => ({ direction: "inbound", body: "x".repeat(4000) })),
      }),
    });

    const res = await POST(req, { params: Promise.resolve({ id: AGENT, vid: VERSION }) });
    const body = (await res.json()) as { error?: { code?: string; message?: string } };

    expect(res.status).toBe(400);
    expect(body.error?.code).toBe("invalid_request");
    expect(body.error?.message).toContain("up to 30 messages and 20,000 characters.");
    expect(testAgentVersion).not.toHaveBeenCalled();
  });

  it("engine failure becomes a checkpoint and readable guidance", async () => {
    const { POST } = await import("./route");
    const req = new NextRequest("http://localhost/x", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sample_message: "oi" }),
    });

    const res = await POST(req, { params: Promise.resolve({ id: AGENT, vid: VERSION }) });
    const body = (await res.json()) as { error?: { code?: string; message?: string } };

    expect(testAgentVersion).toHaveBeenCalledWith(
      requestPool,
      turnDeps,
      expect.objectContaining({
        organizationId: ORG,
        agentId: AGENT,
        versionId: VERSION,
        runId: "run-1",
        sampleMessage: "oi",
      }),
    );
    expect(res.status).toBe(422);
    expect(body.error).toMatchObject({
      code: "preview_failed",
      message: "We couldn't run the test. Check the agent's model, credential and materials.",
    });
    expect(body.error?.message).not.toContain("AI_GATEWAY_API_KEY");
    expect(updates).toContainEqual(expect.objectContaining({
      status: "failed",
      error_code: "preview_failed",
    }));
  });

  const GENERIC_PHRASE =
    "We couldn't run the test. Check the agent's model, credential and materials.";

  async function callTest(): Promise<{
    status: number;
    error?: { code?: string; message?: string };
  }> {
    const { POST } = await import("./route");
    const req = new NextRequest("http://localhost/x", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sample_message: "oi" }),
    });
    const res = await POST(req, { params: Promise.resolve({ id: AGENT, vid: VERSION }) });
    const body = (await res.json()) as { error?: { code?: string; message?: string } };
    return { status: res.status, error: body.error };
  }

  function spyOnLog() {
    return vi.spyOn(logger, "error").mockImplementation(() => undefined);
  }

  it("an unresponsive database is reported as database — and says the credential is not the cause", async () => {
    // The error the issue measured in production: `pg`'s `query_timeout` arrives WITHOUT
    // `code` (see `lib/agent-engine/db/pool.test.ts`) — only the message.
    const log = spyOnLog();
    vi.mocked(testAgentVersion).mockRejectedValueOnce(new Error("Query read timeout"));

    const { status, error } = await callTest();

    expect(status).toBe(502);
    expect([429, 503]).not.toContain(status);
    expect(error?.code).toBe("preview_banco_indisponivel");
    expect(error?.message).toContain("the database didn't respond (unavailable or timed out).");
    expect(error?.message).toContain("The agent's model and credential have nothing to do with this failure — try again in a moment.");
    expect(error?.message).not.toBe(GENERIC_PHRASE);
    // The raw error is NOT lost: a log with the usual marker and the run row.
    expect(log).toHaveBeenCalledWith(
      "[ai.test] o teste do agente falhou",
      expect.objectContaining({ error: "Query read timeout" }),
    );
    expect(updates).toContainEqual(expect.objectContaining({
      status: "failed",
      error_code: "preview_banco_indisponivel",
      error_message: "Query read timeout",
    }));
  });

  it("statement timeout (SQLSTATE 57014) reaches the same database outcome", async () => {
    vi.mocked(testAgentVersion).mockRejectedValueOnce(
      Object.assign(new Error("canceling statement due to statement timeout"), { code: "57014" }),
    );

    const { status, error } = await callTest();

    expect(status).toBe(502);
    expect(error?.code).toBe("preview_banco_indisponivel");
    expect(updates).toContainEqual(expect.objectContaining({
      error_code: "preview_banco_indisponivel",
    }));
  });

  it("provider 401 does not become database: keeps the model and credential message", async () => {
    const log = spyOnLog();
    const fromProvider = Object.assign(new Error("401 Unauthorized: invalid api key"), {
      statusCode: 401,
    });
    vi.mocked(testAgentVersion).mockRejectedValueOnce(fromProvider);

    const { status, error } = await callTest();

    expect(status).toBe(422);
    expect(error).toMatchObject({ code: "preview_failed", message: GENERIC_PHRASE });
    expect(error?.message).not.toContain("banco");
    expect(log).toHaveBeenCalledWith(
      "[ai.test] o teste do agente falhou",
      expect.objectContaining({ error: "401 Unauthorized: invalid api key" }),
    );
    expect(updates).toContainEqual(expect.objectContaining({ error_code: "preview_failed" }));
  });

  // OPPOSITE SIDE (b): a nonexistent model or a missing permission keeps the right
  // message — this is exactly the case where "check model and credential" helps.
  it("a disabled model keeps the model and credential message", async () => {
    vi.mocked(testAgentVersion).mockRejectedValueOnce(
      Object.assign(
        new Error("model not enabled for the org (enabled_models): claude-inexistente"),
        { name: "llm_model_not_enabled" },
      ),
    );

    const { status, error } = await callTest();

    expect(status).toBe(422);
    expect(error).toMatchObject({ code: "preview_failed", message: GENERIC_PHRASE });
    expect(error?.message).not.toContain("banco");
  });

  // OPPOSITE SIDE (c): an unknown exception does NOT get an invented cause. It
  // keeps the generic phrase — same rule as "undefined does not accuse".
  it("an unknown exception keeps the generic phrase", async () => {
    vi.mocked(testAgentVersion).mockRejectedValueOnce(
      new TypeError("Cannot read properties of undefined (reading 'candidates')"),
    );

    const { status, error } = await callTest();

    expect(status).toBe(422);
    expect(error).toMatchObject({ code: "preview_failed", message: GENERIC_PHRASE });
    expect(error?.message).not.toContain("banco");
  });

  // OPPOSITE SIDE (e): the driver message may carry host, user, and SQL. The
  // screen belongs to the organization: it receives the phrase, never the raw text.
  it("a driver message with host and SQL does not reach the screen — only the log", async () => {
    const log = spyOnLog();
    const raw =
      "Query read timeout — postgres://crm:segredo@db.interno:5432/crm — select * from ai_agents";
    vi.mocked(testAgentVersion).mockRejectedValueOnce(new Error(raw));

    const { status, error } = await callTest();

    expect(status).toBe(502);
    expect(error?.message).not.toContain("db.interno");
    expect(error?.message).not.toContain("segredo");
    expect(error?.message).not.toContain("select * from ai_agents");
    expect(log).toHaveBeenCalledWith(
      "[ai.test] o teste do agente falhou",
      expect.objectContaining({ error: raw }),
    );
  });

  it("#4424: a tool error reaches the screen as a code, never the raw text", async () => {
    const raw = "connect ECONNREFUSED — postgres://crm:segredo@db.interno:5432/crm";
    vi.mocked(testAgentVersion).mockResolvedValueOnce({
      ...newPreviewResult(),
      candidates: [{ body: "Olá!", citations: [], trace: [] }],
      ferramentas: [
        { nome: "get_lead_context", estado: "falhou", erro: raw, duracao_ms: 12 },
        { nome: "search_knowledge", estado: "ok", erro: null, duracao_ms: 5 },
      ],
    } as never);
    const { POST } = await import("./route");
    const req = new NextRequest("http://localhost/x", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sample_message: "oi" }),
    });

    const res = await POST(req, { params: Promise.resolve({ id: AGENT, vid: VERSION }) });
    const responseText = await res.text();
    const { data } = JSON.parse(responseText) as {
      data: { ferramentas: Array<{ nome: string; estado: string; erro: string | null }> };
    };

    expect(res.status).toBe(200);
    expect(responseText).not.toContain("db.interno");
    expect(responseText).not.toContain("segredo");
    expect(data.ferramentas).toEqual([
      { nome: "get_lead_context", estado: "falhou", erro: "internal_error", duracao_ms: 12 },
      { nome: "search_knowledge", estado: "ok", erro: null, duracao_ms: 5 },
    ]);
  });

  it("reads from the version only what it uses — config comes from the runtime, not a copy here", async () => {
    const { POST } = await import("./route");
    const req = new NextRequest("http://localhost/x", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sample_message: "oi" }),
    });

    await POST(req, { params: Promise.resolve({ id: AGENT, vid: VERSION }) });

    expect(versionSelects).toHaveLength(1);
    const columns = (versionSelects[0] ?? "").split(",").map((c) => c.trim()).sort();
    expect(columns).toEqual(["channel_session_id", "id"]);
    expect(vi.mocked(testAgentVersion)).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ versionId: VERSION }),
    );
  });
});

// This test isolates the handler; support authority is exercised in its own suite.
vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/impersonate/support")>(),
  requireSupportWrite: vi.fn(async () => null),
  authenticatedSessionId: vi.fn(async () => "f2200000-0000-4000-8000-000000000099"),
}));
