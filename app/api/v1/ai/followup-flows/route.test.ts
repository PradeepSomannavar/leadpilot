import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const deps = vi.hoisted(() => ({
  role: vi.fn(),
  support: vi.fn(),
  audit: vi.fn(),
  client: vi.fn(),
  modulo: vi.fn(),
  admin: vi.fn(),
  validateBearerToken: vi.fn(),
  checkRateLimit: vi.fn(),
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: deps.role }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: deps.support }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));
vi.mock("@/lib/supabase/server", () => ({ createClient: deps.client }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: deps.admin }));
vi.mock("@/lib/installation/modules", () => ({ isModuleEnabled: deps.modulo }));
vi.mock("@/lib/mcp/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/mcp/auth")>("@/lib/mcp/auth");
  return { ...actual, validateBearerToken: deps.validateBearerToken };
});
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: deps.checkRateLimit }));

import { GET, POST } from "./route";

const ORG = "11111111-1111-4111-8111-111111111111";
const ORG_DO_TOKEN = "99999999-9999-4999-8999-999999999999";

function clientFake() {
  const captured: { payload?: Record<string, unknown> } = {};
  const client = {
    from: () => ({
      insert: (payload: Record<string, unknown>) => {
        captured.payload = payload;
        return {
          select: () => ({
            single: async () => ({ data: { id: "novo", status: "draft", ...payload }, error: null }),
          }),
        };
      },
    }),
  };
  return { capturado: captured, client };
}

/** LISTING client (GET) — follows `from(...).select().eq().neq().order()`. */
function listClient() {
  const filters: Array<[string, string, unknown]> = [];
  const chain = {
    select: () => chain,
    eq: (c: string, v: unknown) => (filters.push(["eq", c, v]), chain),
    neq: (c: string, v: unknown) => (filters.push(["neq", c, v]), chain),
    order: async () => ({ data: [], error: null }),
  };
  return { filtros: filters, client: { from: () => chain } };
}

function req(body: unknown) {
  return new NextRequest("http://localhost/api/v1/ai/followup-flows", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function tokenReq(body: unknown, scopes: string[], role = "admin") {
  const { validateBearerToken } = deps;
  void validateBearerToken;
  return {
    request: new NextRequest("http://localhost/api/v1/ai/followup-flows", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer dsk_abc",
      },
      body: JSON.stringify(body),
    }),
    token: {
      organizationId: ORG_DO_TOKEN,
      scopes,
      role,
      actor: { type: "api_token", id: "tok-1" },
      apiTokenId: "tok-1",
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  deps.support.mockResolvedValue(null);
  deps.admin.mockReturnValue({});
  deps.role.mockResolvedValue({
    ok: true,
    user: { id: "eu", idioma: "pt-BR" },
    org: { orgId: ORG, role: "manager" },
  });
  deps.checkRateLimit.mockResolvedValue({ allowed: true });
});

describe("POST /api/v1/ai/followup-flows — service script", () => {
  it("module off: 404 and nothing is written", async () => {
    const { capturado: captured, client } = clientFake();
    deps.client.mockResolvedValue(client);
    deps.modulo.mockResolvedValue(false);

    const res = await POST(req({ name: "Sign-up", surface: "atendimento" }));
    expect(res.status).toBe(404);
    expect(captured.payload).toBeUndefined();
    expect(deps.modulo).toHaveBeenCalledWith(expect.anything(), "fluxos_atendimento");
  });

  it("module on: creates the script with the surface stored", async () => {
    const { capturado: captured, client } = clientFake();
    deps.client.mockResolvedValue(client);
    deps.modulo.mockResolvedValue(true);

    const res = await POST(req({ name: "Sign-up", surface: "atendimento" }));
    expect(res.status).toBe(201);
    expect(captured.payload).toMatchObject({ organization_id: ORG, surface: "atendimento" });
  });

  it("a regular follow-up doesn't check the key nor store a surface", async () => {
    const { capturado: captured, client } = clientFake();
    deps.client.mockResolvedValue(client);

    const res = await POST(req({ name: "Retomada" }));
    expect(res.status).toBe(201);
    expect(deps.modulo).not.toHaveBeenCalled();
    expect(captured.payload).not.toHaveProperty("surface");
  });
});

describe("GET /api/v1/ai/followup-flows — service scripts outside the follow-up list", () => {
  it("without the parameter: only clock flows (the proof found service scripts on the Follow-ups screen)", async () => {
    const { filtros: filters, client } = listClient();
    deps.client.mockResolvedValue(client);
    const res = await GET(new NextRequest("http://localhost/api/v1/ai/followup-flows"));
    expect(res.status).toBe(200);
    expect(filters).toContainEqual(["neq", "surface", "atendimento"]);
  });

  it("?surface=atendimento: only the service scripts", async () => {
    const { filtros: filters, client } = listClient();
    deps.client.mockResolvedValue(client);
    await GET(new NextRequest("http://localhost/api/v1/ai/followup-flows?surface=atendimento"));
    expect(filters).toContainEqual(["eq", "surface", "atendimento"]);
    expect(filters).not.toContainEqual(["neq", "surface", "atendimento"]);
  });

  it("GET: with an mcp:read Bearer, requireRole (session) isn't consulted — the org comes from the token", async () => {
    const { filtros: filters, client } = listClient();
    // The token branch uses createAdminClient() (not the browser session).
    deps.admin.mockReturnValue(client);
    deps.validateBearerToken.mockResolvedValue({
      organizationId: ORG_DO_TOKEN,
      scopes: ["mcp:read", "mcp:write"],
      role: "admin",
      actor: { type: "api_token", id: "tok-1" },
      apiTokenId: "tok-1",
    } as never);

    const res = await GET(
      new NextRequest("http://localhost/api/v1/ai/followup-flows?organization_id=11111111", {
        headers: { authorization: "Bearer dsk_abc" },
      }),
    );
    expect(res.status).toBe(200);
    expect(deps.role).not.toHaveBeenCalled();
    expect(deps.client).not.toHaveBeenCalled();
    expect(deps.admin).toHaveBeenCalled();
    // The token's client is the admin one (no RLS): the org filter is the ONLY fence.
    expect(filters).toContainEqual(["eq", "organization_id", ORG_DO_TOKEN]);
  });
});

describe("auth-dual (issue #1875) — Bearer token on the follow-up routes", () => {
  it("POST: admin with mcp:write creates — requireRole (session) isn't consulted", async () => {
    const { capturado: captured, client } = clientFake();
    deps.admin.mockReturnValue(client); // the token-path insert uses the admin client
    const { request, token } = tokenReq({ name: "Via API" }, ["mcp:read", "mcp:write"]);
    deps.validateBearerToken.mockResolvedValue(token as never);

    const res = await POST(request);
    expect(res.status).toBe(201);
    expect(captured.payload).toMatchObject({ organization_id: ORG_DO_TOKEN, name: "Via API" });
    expect(deps.role).not.toHaveBeenCalled();
  });

  it("a read token (mcp:read only) on a manager write is refused with 403", async () => {
    deps.admin.mockReturnValue(clientFake().client);
    const { request, token } = tokenReq({ name: "Via API" }, ["mcp:read"]);
    deps.validateBearerToken.mockResolvedValue(token as never);

    const res = await POST(request);
    expect(res.status).toBe(403);
    expect(deps.role).not.toHaveBeenCalled();
  });

  it("a token with a role below manager is refused with 403, even with mcp:write", async () => {
    deps.admin.mockReturnValue(clientFake().client);
    const { request, token } = tokenReq({ name: "Via API" }, ["mcp:read", "mcp:write"], "agent");
    deps.validateBearerToken.mockResolvedValue(token as never);

    const res = await POST(request);
    expect(res.status).toBe(403);
  });

  it("no session and no Bearer → requireRole (session) responds 401 before the effect", async () => {
    deps.role.mockResolvedValue({ ok: false, response: new Response(null, { status: 401 }) });
    const res = await POST(req({ name: "Sessão vencida" }));
    expect(res.status).toBe(401);
  });
});
