import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { createAdminClient } from "@/lib/supabase/admin";
import type { Role } from "@/lib/auth/types";
import type * as McpAuthModule from "@/lib/mcp/auth";

const deps = vi.hoisted(() => ({ validateBearerToken: vi.fn() }));

vi.mock("@/lib/mcp/auth", async () => {
  const actual = await vi.importActual<typeof McpAuthModule>("@/lib/mcp/auth");
  return { ...actual, validateBearerToken: deps.validateBearerToken };
});
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => ({})) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true })),
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));

import { GET as getRouters, POST as postRouter } from "./route";
import { DELETE as deleteRouter, GET as getRouter, PATCH as patchRouter } from "./[id]/route";
import { PUT as putMembers } from "./[id]/members/route";
import { POST as testRouter } from "./[id]/test/route";

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const ROUTER_ID = "11111111-1111-4111-8111-111111111111";
const ctx = { params: Promise.resolve({ id: ROUTER_ID }) };

/** The token's role comes from the `role:*` scope; here it goes explicitly alongside. */
function withToken(scopes: string[], role: Role) {
  deps.validateBearerToken.mockResolvedValue({
    organizationId: ORG_ID,
    role,
    actor: { type: "api_token", id: "tok-config", role },
    apiTokenId: "tok-config",
    scopes,
  });
}

function bearer(path: string, method: string, body?: unknown) {
  return new NextRequest(`http://localhost/api/v1/ai/routers${path}`, {
    method,
    headers: { authorization: "Bearer dsk_config", "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

/** Only what DELETE queries: find the org's router and delete it. */
function deleteDb() {
  const filter = {
    eq: () => filter,
    maybeSingle: async () => ({ data: { id: ROUTER_ID }, error: null }),
    then: (resolve: (v: { error: null }) => unknown) => resolve({ error: null }),
  };
  return { from: () => ({ select: () => filter, delete: () => filter }) };
}

beforeEach(() => {
  vi.clearAllMocks();
});

const PORTAS = [
  { nome: "GET /routers", leitura: true, chamar: () => getRouters(bearer("", "GET")) },
  { nome: "GET /routers/:id", leitura: true, chamar: () => getRouter(bearer(`/${ROUTER_ID}`, "GET"), ctx) },
  {
    nome: "POST /routers",
    leitura: false,
    chamar: () => postRouter(bearer("", "POST", { name: "x", channel_session_id: ROUTER_ID })),
  },
  {
    nome: "PATCH /routers/:id",
    leitura: false,
    chamar: () => patchRouter(bearer(`/${ROUTER_ID}`, "PATCH", { name: "x" }), ctx),
  },
  { nome: "DELETE /routers/:id", leitura: false, chamar: () => deleteRouter(bearer(`/${ROUTER_ID}`, "DELETE"), ctx) },
  {
    nome: "PUT /routers/:id/members",
    leitura: false,
    chamar: () => putMembers(bearer(`/${ROUTER_ID}/members`, "PUT", { members: [] }), ctx),
  },
  {
    nome: "POST /routers/:id/test",
    leitura: false,
    chamar: () => testRouter(bearer(`/${ROUTER_ID}/test`, "POST", { message: "oi" }), ctx),
  },
];

const TOKENS_THAT_ALREADY_EXIST = [
  ["mcp:write", "role:admin"],
  ["mcp:read", "mcp:write", "role:admin"],
];

describe("token-based router requires permission to configure AI (#2194)", () => {
  it.each(PORTAS.flatMap((p) => TOKENS_THAT_ALREADY_EXIST.map((scopes) => ({ ...p, scopes }))))(
    "$nome: an already-issued token $scopes receives 403",
    async ({ chamar: call, scopes }) => {
      withToken(scopes, "admin");

      const res = await call();

      expect(res.status).toBe(403);
      expect(createAdminClient).not.toHaveBeenCalled();
    },
  );

  it.each(PORTAS)("$nome: configuration permission without role:admin receives 403", async ({ chamar: call, leitura }) => {
    withToken([leitura ? "config:read" : "config:write", "role:manager"], "manager");

    const res = await call();

    expect(res.status).toBe(403);
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it.each(PORTAS.filter((p) => !p.leitura))("$nome: config:read + role:admin cannot write (403)", async ({ chamar: call }) => {
    withToken(["config:read", "role:admin"], "admin");

    const res = await call();

    expect(res.status).toBe(403);
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it("a NEW token with config:write + role:admin deletes the router (200)", async () => {
    withToken(["config:write", "role:admin"], "admin");
    vi.mocked(createAdminClient).mockReturnValue(deleteDb() as never);

    const res = await deleteRouter(bearer(`/${ROUTER_ID}`, "DELETE"), ctx);

    expect(res.status).toBe(200);
  });
});
