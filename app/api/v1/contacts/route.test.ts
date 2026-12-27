import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import type { AuthUser } from "@/lib/auth/types";
import { isPublicPath } from "@/lib/auth/public-paths";
import { McpAuthError, extractBearer } from "@/lib/mcp/auth";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { listContactsHandler } from "./_handler";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("./_handler", () => ({
  listContactsHandler: vi.fn(async () => ({ contacts: [], cursor: null, has_more: false })),
  createContactHandler: vi.fn(),
}));

vi.mock("@/lib/mcp/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/mcp/auth")>("@/lib/mcp/auth");
  return { ...actual, validateBearerToken: vi.fn() };
});

// Must come AFTER the vi.mock above to pick up the mocked validateBearerToken.
const { validateBearerToken } = await import("@/lib/mcp/auth");

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_ORG = "33333333-3333-4333-8333-333333333333";
const USER_ID = "11111111-1111-4111-8111-111111111111";

const FAKE_SESSION_CLIENT = { session: true } as never;
const FAKE_ADMIN_CLIENT = { admin: true } as never;

function req(url = "http://localhost/api/v1/contacts", headers?: HeadersInit) {
  return new NextRequest(url, { headers });
}

function mockValidSession(): void {
  const user: AuthUser = {
    id: USER_ID,
    email: "a@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG_ID, organization_name: "Org", role: "viewer" }],
  };
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user,
    org: { orgId: ORG_ID, name: "Org", role: "viewer" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(createClient).mockResolvedValue(FAKE_SESSION_CLIENT);
  vi.mocked(createAdminClient).mockReturnValue(FAKE_ADMIN_CLIENT);
});

describe("GET /api/v1/contacts — browser session", () => {
  it("returns 200 and lists contacts from the active org for a valid session (cookie client)", async () => {
    mockValidSession();
    const { GET } = await import("./route");
    const res = await GET(req());

    expect(res.status).toBe(200);
    expect(vi.mocked(listContactsHandler).mock.calls[0]?.[0]).toBe(FAKE_SESSION_CLIENT);
    expect(vi.mocked(listContactsHandler).mock.calls[0]?.[1]).toMatchObject({
      organization_id: ORG_ID,
      actor: { type: "user", id: USER_ID },
    });
  });

  it("forwards the 401 from requireRole without a session or Bearer token", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("unauthenticated", "Auth required.", 401, {}),
    });
    const { GET } = await import("./route");
    const res = await GET(req());

    expect(res.status).toBe(401);
    expect(listContactsHandler).not.toHaveBeenCalled();
  });
});

describe("GET /api/v1/contacts — Bearer (external integrations)", () => {
  function mockValidToken(over: Partial<{ organizationId: string; scopes: string[]; role: string }> = {}) {
    vi.mocked(validateBearerToken).mockResolvedValue({
      organizationId: over.organizationId ?? ORG_ID,
      role: (over.role ?? "agent") as never,
      actor: { type: "ai_agent", id: "run-1", role: (over.role ?? "agent") as never, api_token_id: "tok-1" },
      apiTokenId: "tok-1",
      scopes: over.scopes ?? ["mcp:read"],
    });
  }

  it("returns 200 for a valid Bearer with mcp:read and resolves the org from the TOKEN (admin client)", async () => {
    mockValidToken({ organizationId: ORG_ID });
    const { GET } = await import("./route");
    const res = await GET(req("http://localhost/api/v1/contacts", { authorization: "Bearer dsk_abc_def" }));

    expect(res.status).toBe(200);
    expect(requireRole).not.toHaveBeenCalled();
    expect(vi.mocked(listContactsHandler).mock.calls[0]?.[0]).toBe(FAKE_ADMIN_CLIENT);
    expect(vi.mocked(listContactsHandler).mock.calls[0]?.[1]).toMatchObject({
      organization_id: ORG_ID,
      actor: { type: "ai_agent", api_token_id: "tok-1" },
    });
  });

  it("returns 401 for an invalid or revoked Bearer without calling the handler", async () => {
    vi.mocked(validateBearerToken).mockRejectedValue(
      new McpAuthError(-32001, 401, "Token not recognized."),
    );
    const { GET } = await import("./route");
    const res = await GET(req("http://localhost/api/v1/contacts", { authorization: "Bearer dsk_xxx_yyy" }));

    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("unauthenticated");
    expect(listContactsHandler).not.toHaveBeenCalled();
  });

  it("uses session mode without the Authorization header rather than treating an empty string as a token", async () => {
    mockValidSession();
    const { GET } = await import("./route");
    const res = await GET(req());

    expect(res.status).toBe(200);
    expect(validateBearerToken).not.toHaveBeenCalled();
    expect(requireRole).toHaveBeenCalled();
  });

  it("returns 403 for a valid Bearer without mcp:read and does not call the handler", async () => {
    mockValidToken({ scopes: [] });
    const { GET } = await import("./route");
    const res = await GET(req("http://localhost/api/v1/contacts", { authorization: "Bearer dsk_abc_def" }));

    expect(res.status).toBe(403);
    expect(listContactsHandler).not.toHaveBeenCalled();
  });

  it("a token cannot read another organization's contacts: organization_id comes from the token, not the client", async () => {
    mockValidToken({ organizationId: ORG_ID });
    const { GET } = await import("./route");
    const res = await GET(
      req(`http://localhost/api/v1/contacts?organization_id=${OTHER_ORG}`, {
        authorization: "Bearer dsk_abc_def",
      }),
    );

    expect(res.status).toBe(200);
    expect(vi.mocked(listContactsHandler).mock.calls[0]?.[1]).toMatchObject({
      organization_id: ORG_ID,
    });
  });

  it("extractBearer distinguishes a missing header from an empty token", () => {
    expect(extractBearer(null)).toBeNull();
    expect(extractBearer("")).toBeNull();
    expect(extractBearer("Bearer ")).toBeNull();
  });
});

describe("GET /api/v1/contacts — reachable without a cookie (proxy)", () => {
  it("is in PUBLIC_PATHS so the proxy doesn't reject the Bearer before the route decides", () => {
    expect(
      isPublicPath("/api/v1/contacts"),
      "sem esta entrada, todo Bearer válido recebe 401 do proxy.ts antes de chegar " +
        "em app/api/v1/contacts/route.ts — o 401 vem com a mensagem genérica do proxy " +
        '("Authentication required"), não com a da rota.',
    ).toBe(true);
  });

  it("does not allow subroutes that don't yet support Bearer", () => {
    expect(isPublicPath("/api/v1/contacts/algum-id")).toBe(false);
    expect(isPublicPath("/api/v1/contacts/import")).toBe(false);
  });
});
