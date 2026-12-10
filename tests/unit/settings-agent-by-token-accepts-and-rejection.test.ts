import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { validateBearerToken } from "@/lib/mcp/auth";
import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => ({})) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true })),
}));
vi.mock("@/lib/mcp/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/mcp/auth")>()),
  validateBearerToken: vi.fn(),
}));

const ORG_DO_TOKEN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const AGENT = "33333333-3333-4333-8333-333333333333";
const VERSION = "44444444-4444-4444-8444-444444444444";


const filters: [string, unknown][] = [];

function supabaseEmpty() {
  const n: Record<string, unknown> = {};
  n.from = () => n;
  n.select = () => n;
  n.eq = (column: string, value: unknown) => {
    filters.push([column, value]);
    return n;
  };
  n.maybeSingle = async () => ({ data: null, error: null });
  return n;
}

function token(scenarios: { scopes: string[]; role: string }): void {
  vi.mocked(validateBearerToken).mockResolvedValue({
    organizationId: ORG_DO_TOKEN,
    scopes: scenarios.scopes,
    role: scenarios.role,
    actor: { type: "api_token", id: "tok-1", role: scenarios.role },
    apiTokenId: "tok-1",
  } as never);
}

async function get(headers?: Record<string, string>): Promise<Response> {
  const { GET } = await import("@/app/api/v1/ai/agents/[id]/versions/[vid]/route");
  const req = new NextRequest(
    `http://localhost/api/v1/ai/agents/${AGENT}/versions/${VERSION}`,
    { headers },
  );
  return GET(req, { params: Promise.resolve({ id: AGENT, vid: VERSION }) });
}

beforeEach(() => {
  vi.clearAllMocks();
  filters.length = 0;
  vi.mocked(requireRole).mockResolvedValue({
    ok: false,
    response: new Response(JSON.stringify({ error: { code: "unauthenticated" } }), {
      status: 401,
      headers: { "content-type": "application/json" },
    }),
  } as never);
  vi.mocked(validateBearerToken).mockResolvedValue({
    organizationId: ORG_DO_TOKEN,
    scopes: ["config:read"],
    role: "admin",
    actor: { type: "api_token", id: "tok-1", role: "admin" },
    apiTokenId: "tok-1",
  } as never);
  vi.mocked(createAdminClient).mockReturnValue(supabaseEmpty() as never);
});

describe("configure the agent by token (issue #2052)", () => {
  it("accepts Bearer with config:read and admin role, and filters the org by the token line", async () => {
    token({ scopes: ["config:read"], role: "admin" });

    const response = await get({ authorization: "Bearer dsk_abc_def" });



    expect(response.status).toBe(404);
    expect(validateBearerToken).toHaveBeenCalledWith(
      expect.stringMatching(/^Bearer dsk_abc_def$/),
    );

    expect(requireRole).not.toHaveBeenCalled();

    expect(filters).toContainEqual(["organization_id", ORG_DO_TOKEN]);
  });

  it("refuses token without required scope (403)", async () => {
    token({ scopes: ["mcp:write"], role: "admin" });

    const response = await get({ authorization: "Bearer dsk_abc_def" });

    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe("forbidden_role");
  });

  it("refuses token with scope but role below minimum (403)", async () => {


    token({ scopes: ["config:read"], role: "manager" });

    const response = await get({ authorization: "Bearer dsk_abc_def" });

    expect(response.status).toBe(403);
    expect(requireRole).not.toHaveBeenCalled();
  });

  it("refuses invalid token with 401 and does not drop the session", async () => {
    const { McpAuthError } = await import("@/lib/mcp/auth");
    vi.mocked(validateBearerToken).mockRejectedValue(
      new McpAuthError(-32001, 401, "Token inválido."),
    );

    const response = await get({ authorization: "Bearer dsk_ruim_ruim" });

    expect(response.status).toBe(401);
    expect(requireRole).not.toHaveBeenCalled();
  });

  it("without Authorization continues in the session: 401 when there is no session", async () => {
    const response = await get();

    expect(response.status).toBe(401);
    expect(validateBearerToken).not.toHaveBeenCalled();
    expect(requireRole).toHaveBeenCalled();
  });
});

const BEARER = { authorization: "Bearer dsk_abc_def", "content-type": "application/json" };

type Port = { nome: string; chamar: () => Promise<Response> };

function req(path: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(`http://localhost/api/v1/ai/agents/${AGENT}${path}`, {
    method,
    headers: BEARER,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const PORTAS_OF_WRITE: Port[] = [
  {
    nome: "PATCH /agents/:id (pausar, alterar)",
    chamar: async () => {
      const { PATCH } = await import("@/app/api/v1/ai/agents/[id]/route");
      return PATCH(req("", "PATCH", { paused_at: "2026-10-05T12:00:00.000Z" }), {
        params: Promise.resolve({ id: AGENT }),
      });
    },
  },
  {
    nome: "DELETE /agents/:id (arquivar)",
    chamar: async () => {
      const { DELETE } = await import("@/app/api/v1/ai/agents/[id]/route");
      return DELETE(req("", "DELETE"), { params: Promise.resolve({ id: AGENT }) });
    },
  },
  {
    nome: "PATCH /agents/:id/versions/:vid (editar rascunho)",
    chamar: async () => {
      const { PATCH } = await import("@/app/api/v1/ai/agents/[id]/versions/[vid]/route");
      return PATCH(req(`/versions/${VERSION}`, "PATCH", { system_prompt: "x" }), {
        params: Promise.resolve({ id: AGENT, vid: VERSION }),
      });
    },
  },
  {
    nome: "POST /agents/:id/publish (publicar)",
    chamar: async () => {
      const { POST } = await import("@/app/api/v1/ai/agents/[id]/publish/route");
      return POST(req("/publish", "POST", { version_id: VERSION }), {
        params: Promise.resolve({ id: AGENT }),
      });
    },
  },
  {
    nome: "POST /agents/:id/versions/:vid/test (testar)",
    chamar: async () => {
      const { POST } = await import("@/app/api/v1/ai/agents/[id]/versions/[vid]/test/route");
      return POST(req(`/versions/${VERSION}/test`, "POST", { sample_message: "oi" }), {
        params: Promise.resolve({ id: AGENT, vid: VERSION }),
      });
    },
  },
];

const PORTAS_OF_READING: Port[] = [
  {
    nome: "GET /agents/:id",
    chamar: async () => {
      const { GET } = await import("@/app/api/v1/ai/agents/[id]/route");
      return GET(req("", "GET"), { params: Promise.resolve({ id: AGENT }) });
    },
  },
  { nome: "GET /agents/:id/versions/:vid", chamar: () => get({ authorization: "Bearer dsk_abc_def" }) },
];

describe("token that ALREADY exists does not gain configuration power (PR decision #2194)", () => {
  it.each(PORTAS_OF_WRITE)("$name: mcp:write + role:admin → 403", async ({ chamar: call }) => {
    token({ scopes: ["mcp:read", "mcp:write", "role:admin"], role: "admin" });

    const response = await call();

    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe("forbidden_role");
    expect(validateBearerToken).toHaveBeenCalled();
    expect(requireRole).not.toHaveBeenCalled();

    expect(filters).toEqual([]);
  });

  it.each(PORTAS_OF_READING)("$name: mcp:read + role:admin → 403", async ({ chamar: call }) => {
    token({ scopes: ["mcp:read", "mcp:write", "role:admin"], role: "admin" });

    const response = await call();

    expect(response.status).toBe(403);
    expect(filters).toEqual([]);
  });

  it.each(PORTAS_OF_WRITE)("$name: config:write paperless admin → 403", async ({ chamar: call }) => {
    token({ scopes: ["config:write", "role:manager"], role: "manager" });

    const response = await call();

    expect(response.status).toBe(403);
    expect(filters).toEqual([]);
  });
});

describe("config:read does not write; config:write passes auth", () => {
  it.each(PORTAS_OF_WRITE)("$name: config:read + role:admin → 403", async ({ chamar: call }) => {
    token({ scopes: ["config:read", "role:admin"], role: "admin" });

    const response = await call();

    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe("forbidden_role");
    expect(filters).toEqual([]);
  });

  it.each(PORTAS_OF_WRITE)("$name: config:write + role:admin passes auth", async ({ chamar: call }) => {
    token({ scopes: ["config:write", "role:admin"], role: "admin" });

    const response = await call();



    expect([401, 403]).not.toContain(response.status);
    expect(requireRole).not.toHaveBeenCalled();
  });
});

describe("NEW token with config:write pauses the agent, and audit names the token", () => {
  it("PATCH paused_at per token → 200, UPDATE on token org, audit ai_agent.paused with token id", async () => {
    token({ scopes: ["config:write", "role:admin"], role: "admin" });
    const recorded: Record<string, unknown>[] = [];
    const existing = { id: AGENT, organization_id: ORG_DO_TOKEN, published_version_id: null, config: {} };
    const n: Record<string, unknown> = {};
    n.from = () => n;
    n.select = () => n;
    n.eq = (column: string, value: unknown) => {
      filters.push([column, value]);
      return n;
    };
    n.update = (payload: Record<string, unknown>) => {
      recorded.push(payload);
      return n;
    };
    n.maybeSingle = async () => ({ data: existing, error: null });
    n.single = async () => ({ data: { ...existing, ...recorded[0] }, error: null });
    vi.mocked(createAdminClient).mockReturnValue(n as never);

    const response = await PORTAS_OF_WRITE[0]!.chamar();

    expect(response.status).toBe(200);
    expect(recorded).toEqual([{ paused_at: "2026-10-05T12:00:00.000Z" }]);
    expect(filters).toContainEqual(["organization_id", ORG_DO_TOKEN]);
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "ai_agent.paused",
        actorUserId: null,
        actorApiTokenId: "tok-1",
        organizationId: ORG_DO_TOKEN,
        resourceId: AGENT,
      }),
    );
  });
});
