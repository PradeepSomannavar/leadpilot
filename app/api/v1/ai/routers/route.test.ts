import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { fail } from "@/lib/api/wrappers";
import type { AuthUser } from "@/lib/auth/types";
import { McpAuthError } from "@/lib/mcp/auth";
import type * as McpAuthModule from "@/lib/mcp/auth";

const dualDeps = vi.hoisted(() => ({
  validateBearerToken: vi.fn(),
  checkRateLimit: vi.fn(),
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => ({})) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/mcp/auth", async () => {
  const actual = await vi.importActual<typeof McpAuthModule>("@/lib/mcp/auth");
  return { ...actual, validateBearerToken: dualDeps.validateBearerToken };
});
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: dualDeps.checkRateLimit,
}));

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG_ID = "33333333-3333-4333-8333-333333333333";
const SESSION_ID = "44444444-4444-4444-8444-444444444444";
let lastInserted: Record<string, unknown> | null = null;
let lastFilters: Array<{ table: string; column: string; value: unknown }> = [];

function mockAuthzOk(role: "agent" | "admin" = "admin") {
  const user: AuthUser = {
    id: USER_ID,
    email: "a@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG_ID, organization_name: "Org", role }],
  };
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user,
    org: { orgId: ORG_ID, name: "Org", role },
  });
}

interface AdminCfg {
  routersSelect?: { data?: unknown[] | null; error?: unknown };
  membersSelect?: { data?: unknown[] | null; error?: unknown };
  insertResult?: { data?: unknown; error?: unknown };
  sessionFound?: boolean;
  /** Database without migration 0106: the query WITH `archived_at` returns 42703. */
  sessionSemColunaArchived?: boolean;
  /** Real query failure (not a missing column) — it can't become a 404. */
  sessionError?: { code?: string; message?: string };
}

function makeAdminStub(cfg: AdminCfg) {
  return {
    from(table: string) {
      if (table === "channel_sessions") {
        let usedIs = false;
        const builder = {
          select() {
            return builder;
          },
          eq(column: string, value: unknown) {
            lastFilters.push({ table, column, value });
            return builder;
          },
          is() {
            usedIs = true;
            return builder;
          },
          maybeSingle() {
            if (cfg.sessionError) {
              return Promise.resolve({ data: null, error: cfg.sessionError });
            }
            if (cfg.sessionSemColunaArchived && usedIs) {
              return Promise.resolve({
                data: null,
                error: {
                  code: "42703",
                  message: 'column channel_sessions_1.archived_at does not exist',
                },
              });
            }
            return Promise.resolve(
              cfg.sessionFound === false ? { data: null, error: null } : { data: { id: SESSION_ID }, error: null },
            );
          },
        };
        return builder;
      }
      if (table === "ai_routers") {
        let insertedRow: Record<string, unknown> | undefined;
        const builder = {
          select() {
            return builder;
          },
          eq(column: string, value: unknown) {
            lastFilters.push({ table, column, value });
            return builder;
          },
          order() {
            return Promise.resolve(cfg.routersSelect ?? { data: [], error: null });
          },
          insert(row: Record<string, unknown>) {
            insertedRow = row;
            lastInserted = row;
            return {
              select() {
                return {
                  single() {
                    return Promise.resolve(cfg.insertResult ?? { data: null, error: null });
                  },
                };
              },
            };
          },
          __lastInsert: () => insertedRow,
        };
        return builder;
      }
      if (table === "ai_router_members") {
        const builder = {
          select() {
            return builder;
          },
          eq(column: string, value: unknown) {
            lastFilters.push({ table, column, value });
            return Promise.resolve(cfg.membersSelect ?? { data: [], error: null });
          },
        };
        return builder;
      }
      throw new Error(`unexpected table ${table}`);
    },
  };
}

function getReq() {
  return new NextRequest("http://localhost/api/v1/ai/routers");
}

function postReq(body: unknown) {
  return new NextRequest("http://localhost/api/v1/ai/routers", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

function bearerReq(method: "GET" | "POST", body?: unknown) {
  return new NextRequest("http://localhost/api/v1/ai/routers?organization_id=ignorada", {
    method,
    headers: {
      authorization: "Bearer dsk_router",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

function token(scopes: string[], role: "agent" | "admin" = "admin") {
  return {
    organizationId: OTHER_ORG_ID,
    scopes,
    role,
    actor: { type: "api_token", id: "tok-router" },
    apiTokenId: "tok-router",
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  lastInserted = null;
  lastFilters = [];
  dualDeps.checkRateLimit.mockResolvedValue({ allowed: true });
});

describe("GET /api/v1/ai/routers", () => {
  it("no auth → forwards authz.response", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("unauthenticated", "Auth required.", 401, {}),
    });
    const { GET } = await import("./route");
    const res = await GET(getReq());
    expect(res.status).toBe(401);
  });

  it("lists the org's routers with an aggregated member_count", async () => {
    mockAuthzOk("agent");
    const routerRow = {
      id: "r1",
      name: "Roteador principal",
      channel_session_id: SESSION_ID,
      is_active: true,
      fallback_agent_id: null,
      updated_at: "2026-07-26T00:00:00Z",
    };
    vi.mocked(createAdminClient).mockReturnValue(
      makeAdminStub({
        routersSelect: { data: [routerRow], error: null },
        membersSelect: { data: [{ router_id: "r1" }, { router_id: "r1" }], error: null },
      }) as never,
    );

    const { GET } = await import("./route");
    const res = await GET(getReq());
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { routers: Array<{ id: string; member_count: number }> } };
    expect(body.data.routers).toEqual([{ ...routerRow, member_count: 2 }]);
  });

  it("error listing routers → 500 internal_error", async () => {
    mockAuthzOk("agent");
    vi.mocked(createAdminClient).mockReturnValue(
      makeAdminStub({ routersSelect: { data: null, error: { message: "boom" } } }) as never,
    );
    const { GET } = await import("./route");
    const res = await GET(getReq());
    expect(res.status).toBe(500);
  });
});

describe("POST /api/v1/ai/routers", () => {
  it("a new router starts with eight messages; a value outside 0–16 is refused", async () => {
    mockAuthzOk("admin");
    vi.mocked(createAdminClient).mockReturnValue(makeAdminStub({ insertResult: { data: { id: "new-router-1" }, error: null } }) as never);
    const { POST } = await import("./route");
    expect((await POST(postReq({ name: "Router", channel_session_id: SESSION_ID }))).status).toBe(201);
    expect(lastInserted?.config).toMatchObject({ context_message_count: 8 });
    lastInserted = null;
    expect((await POST(postReq({ name: "Router", channel_session_id: SESSION_ID,
      config: { context_message_count: 17 } }))).status).toBe(422);
    expect(lastInserted).toBeNull();
  });
  it("creates a router; organization_id comes from requireRole even if the body sends another", async () => {
    mockAuthzOk("admin");
    const admin = makeAdminStub({ insertResult: { data: { id: "new-router-1" }, error: null } });
    vi.mocked(createAdminClient).mockReturnValue(admin as never);

    const { POST } = await import("./route");
    const res = await POST(
      postReq({
        name: "Router",
        channel_session_id: SESSION_ID,
        organization_id: OTHER_ORG_ID, // must be ignored
      }),
    );

    expect(res.status).toBe(201);
    const body = (await res.json()) as { data: { id: string } };
    expect(body.data).toEqual({ id: "new-router-1" });

    const inserted = (admin.from("ai_routers") as unknown as { __lastInsert: () => Record<string, unknown> });
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({ action: "ai.router_created", organizationId: ORG_ID, resourceId: "new-router-1" }),
    );
    void inserted;
  });

  it("invalid body (empty name) → 422 validation_failed", async () => {
    mockAuthzOk("admin");
    vi.mocked(createAdminClient).mockReturnValue(makeAdminStub({}) as never);

    const { POST } = await import("./route");
    const res = await POST(postReq({ name: "", channel_session_id: SESSION_ID }));
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("validation_failed");
    expect(audit).not.toHaveBeenCalled();
  });

  it("channel_session_id from another org → 404 channel_session_not_found (not 201, not 409)", async () => {
    mockAuthzOk("admin");
    const admin = makeAdminStub({ sessionFound: false, insertResult: { data: { id: "new-router-1" }, error: null } });
    vi.mocked(createAdminClient).mockReturnValue(admin as never);

    const { POST } = await import("./route");
    const res = await POST(postReq({ name: "Router", channel_session_id: SESSION_ID }));

    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("channel_session_not_found");
    expect(audit).not.toHaveBeenCalled();
  });

  it("database without the archived_at column (42703) → retries without the filter and CREATES, instead of 404", async () => {
    mockAuthzOk("admin");
    vi.mocked(createAdminClient).mockReturnValue(
      makeAdminStub({
        sessionSemColunaArchived: true,
        insertResult: { data: { id: "new-router-1" }, error: null },
      }) as never,
    );

    const { POST } = await import("./route");
    const res = await POST(postReq({ name: "Router", channel_session_id: SESSION_ID }));

    expect(res.status).toBe(201);
    const body = (await res.json()) as { data: { id: string } };
    expect(body.data).toEqual({ id: "new-router-1" });
  });

  it("real query failure → 500, never 404 (don't claim an absence that wasn't verified)", async () => {
    mockAuthzOk("admin");
    vi.mocked(createAdminClient).mockReturnValue(
      makeAdminStub({
        sessionError: { code: "57014", message: "canceling statement due to statement timeout" },
        insertResult: { data: { id: "new-router-1" }, error: null },
      }) as never,
    );

    const { POST } = await import("./route");
    const res = await POST(postReq({ name: "Router", channel_session_id: SESSION_ID }));

    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("internal_error");
    expect(audit).not.toHaveBeenCalled();
  });

  it("channel_session already has an active router (23505) → handled 409, not a raw 500", async () => {
    mockAuthzOk("admin");
    vi.mocked(createAdminClient).mockReturnValue(
      makeAdminStub({ insertResult: { data: null, error: { code: "23505", message: "duplicate" } } }) as never,
    );

    const { POST } = await import("./route");
    const res = await POST(postReq({ name: "Router", channel_session_id: SESSION_ID }));
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("router_already_exists");
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("router auth dual", () => {
  it("valid Bearer with config:read lists only the token's organization", async () => {
    dualDeps.validateBearerToken.mockResolvedValue(token(["config:read"]) as never);
    vi.mocked(createAdminClient).mockReturnValue(makeAdminStub({}) as never);

    const { GET } = await import("./route");
    const res = await GET(bearerReq("GET"));

    expect(res.status).toBe(200);
    expect(requireRole).not.toHaveBeenCalled();
    expect(lastFilters).toContainEqual({
      table: "ai_routers",
      column: "organization_id",
      value: OTHER_ORG_ID,
    });
    expect(lastFilters).toContainEqual({
      table: "ai_router_members",
      column: "organization_id",
      value: OTHER_ORG_ID,
    });
  });

  it("valid Bearer with config:write creates in the token's organization and audits the token", async () => {
    dualDeps.validateBearerToken.mockResolvedValue(token(["config:write"]) as never);
    vi.mocked(createAdminClient).mockReturnValue(
      makeAdminStub({ insertResult: { data: { id: "new-router-token" }, error: null } }) as never,
    );

    const { POST } = await import("./route");
    const res = await POST(
      bearerReq("POST", {
        name: "Via API",
        channel_session_id: SESSION_ID,
        organization_id: ORG_ID,
      }),
    );

    expect(res.status).toBe(201);
    expect(lastInserted).toMatchObject({
      organization_id: OTHER_ORG_ID,
      created_by: null,
    });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: null,
        actorApiTokenId: "tok-router",
        organizationId: OTHER_ORG_ID,
      }),
    );
  });

  it("insufficient scope responds 403 before querying the database", async () => {
    dualDeps.validateBearerToken.mockResolvedValue(token(["config:read"]) as never);
    const { POST } = await import("./route");

    const res = await POST(
      bearerReq("POST", { name: "Sem poder", channel_session_id: SESSION_ID }),
    );

    expect(res.status).toBe(403);
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  // #2194: an already-issued token gains no power on update — not even the list, which
  // exposes channel_session_id and fallback_agent_id.
  it.each([
    { nome: "mcp:read de admin", scopes: ["mcp:read"], role: "admin" as const },
    { nome: "config:read sem papel de admin", scopes: ["config:read"], role: "agent" as const },
  ])("Bearer with $nome cannot list (403)", async ({ scopes, role }) => {
    dualDeps.validateBearerToken.mockResolvedValue(token(scopes, role) as never);
    const { GET } = await import("./route");

    const res = await GET(bearerReq("GET"));

    expect(res.status).toBe(403);
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it.each(["inválido", "revogado"])("Bearer %s responde 401", async () => {
    dualDeps.validateBearerToken.mockRejectedValue(
      new McpAuthError(-32001, 401, "Token inválido ou revogado."),
    );
    const { GET } = await import("./route");

    const res = await GET(bearerReq("GET"));

    expect(res.status).toBe(401);
    expect(requireRole).not.toHaveBeenCalled();
  });

  it("Bearer write respects the cap before any effect", async () => {
    dualDeps.validateBearerToken.mockResolvedValue(token(["config:write"]) as never);
    dualDeps.checkRateLimit.mockResolvedValueOnce({ allowed: false });
    const { POST } = await import("./route");

    const res = await POST(
      bearerReq("POST", { name: "Acima do teto", channel_session_id: SESSION_ID }),
    );

    expect(res.status).toBe(429);
    expect(lastInserted).toBeNull();
    expect(audit).not.toHaveBeenCalled();
  });
});

// This test isolates the handler; support authority is exercised in its own suite.
vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/impersonate/support")>(),
  requireSupportWrite: vi.fn(async () => null),
  authenticatedSessionId: vi.fn(async () => "f2200000-0000-4000-8000-000000000099"),
}));
