import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { requireRole } from "@/lib/auth/require-role";
import type { AuthUser } from "@/lib/auth/types";
import { isPublicPath } from "@/lib/auth/public-paths";
import { McpAuthError } from "@/lib/mcp/auth";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { CHAVE_PROVA_NASCIMENTO_META } from "@/lib/leads/prova-meta-lead-submitted";
import { updateLeadHandler } from "../_handler";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("../_handler", () => ({
  updateLeadHandler: vi.fn(async () => ({ id: "l-1", title: "Updated" })),
}));

vi.mock("@/lib/mcp/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/mcp/auth")>("@/lib/mcp/auth");
  return { ...actual, validateBearerToken: vi.fn() };
});

// Must come AFTER the vi.mock above — gets the mocked version of validateBearerToken.
const { validateBearerToken } = await import("@/lib/mcp/auth");

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const LEAD_ID = "33333333-3333-4333-8333-333333333333";

const OTHER_ORG = "99999999-9999-4999-8999-999999999999";
const FAKE_SESSION_CLIENT = { session: true } as never;
const FAKE_ADMIN_CLIENT = { admin: true } as never;

const params = { params: Promise.resolve({ id: LEAD_ID }) };

function patchReq(body: unknown, headers?: HeadersInit): NextRequest {
  return new NextRequest(`http://localhost/api/v1/leads/${LEAD_ID}`, {
    method: "PATCH",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json", ...headers },
  });
}

function validSession(): void {
  const user: AuthUser = {
    id: USER_ID,
    email: "a@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG_ID, organization_name: "Org", role: "agent" }],
  };
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user,
    org: { orgId: ORG_ID, name: "Org", role: "agent" },
  } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(createClient).mockResolvedValue(FAKE_SESSION_CLIENT);
  vi.mocked(createAdminClient).mockReturnValue(FAKE_ADMIN_CLIENT);
  vi.mocked(checkRateLimit).mockResolvedValue({ allowed: true } as never);
});

describe("PATCH /api/v1/leads/[id] — browser session", () => {
    it("valid session → 200, updates (cookie client)", async () => {
    validSession();
    const { PATCH } = await import("./route");
    const res = await PATCH(patchReq({ title: "Novo título" }), params);

    expect(res.status).toBe(200);
    expect(vi.mocked(updateLeadHandler).mock.calls[0]?.[0]).toBe(FAKE_SESSION_CLIENT);
    expect(vi.mocked(updateLeadHandler).mock.calls[0]?.[1]).toMatchObject({
      organization_id: ORG_ID,
      actor: { type: "user", id: USER_ID },
    });
  });

    it("no session and no Bearer → 401, relays requireRole response", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("unauthenticated", "Auth required.", 401, {}),
    } as never);
    const { PATCH } = await import("./route");
    const res = await PATCH(patchReq({ title: "x" }), params);

    expect(res.status).toBe(401);
    expect(updateLeadHandler).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/v1/leads/[id] — Bearer (process monitoring)", () => {
  function tokenOk(over: Partial<{ organizationId: string; scopes: string[]; role: string }> = {}) {
    vi.mocked(validateBearerToken).mockResolvedValue({
      organizationId: over.organizationId ?? ORG_ID,
      role: (over.role ?? "agent") as never,
      actor: {
        type: "ai_agent",
        id: "run-1",
        role: (over.role ?? "agent") as never,
        api_token_id: "tok-1",
      },
      apiTokenId: "tok-1",
      scopes: over.scopes ?? ["mcp:write"],
    });
  }

    it("valid Bearer with mcp:write scope → 200, org resolved from TOKEN (admin client)", async () => {
    tokenOk({ organizationId: ORG_ID });
    const { PATCH } = await import("./route");
    const res = await PATCH(
      patchReq(
        { custom_fields: { "Andamento atual": "aguardando laudo pericial" } },
        {
          authorization: "Bearer dsk_abc_def",
        },
      ),
      params,
    );

    expect(res.status).toBe(200);
    expect(requireRole).not.toHaveBeenCalled();
    expect(vi.mocked(updateLeadHandler).mock.calls[0]?.[0]).toBe(FAKE_ADMIN_CLIENT);
    expect(vi.mocked(updateLeadHandler).mock.calls[0]?.[1]).toMatchObject({
      organization_id: ORG_ID,
      actor: { type: "ai_agent", api_token_id: "tok-1" },
    });
  });

    it("invalid/revoked Bearer → 401, no handler call", async () => {
    vi.mocked(validateBearerToken).mockRejectedValue(
      new McpAuthError(-32001, 401, "Token not recognized."),
    );
    const { PATCH } = await import("./route");
    const res = await PATCH(
      patchReq({ title: "x" }, { authorization: "Bearer dsk_xxx_yyy" }),
      params,
    );

    expect(res.status).toBe(401);
    expect(updateLeadHandler).not.toHaveBeenCalled();
  });

    it("valid Bearer WITHOUT mcp:write scope → 403, no handler call", async () => {
    tokenOk({ scopes: ["mcp:read"] });
    const { PATCH } = await import("./route");
    const res = await PATCH(
      patchReq({ title: "x" }, { authorization: "Bearer dsk_abc_def" }),
      params,
    );

    expect(res.status).toBe(403);
    expect(updateLeadHandler).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/v1/leads/[id] — reachable without cookie (proxy)", () => {
    it("is in PUBLIC_PATHS by UUID shape — otherwise the proxy blocks Bearer before the route can decide", () => {
    expect(isPublicPath(`/api/v1/leads/${LEAD_ID}`)).toBe(true);
  });

    it("does NOT allow literal siblings of /api/v1/leads/, which don't accept Bearer", () => {
    expect(isPublicPath("/api/v1/leads/bulk")).toBe(false);
  });
});

describe("PATCH /api/v1/leads/[id] — Bearer write ceiling", () => {
  function tokenOk(): void {
    vi.mocked(validateBearerToken).mockResolvedValue({
      organizationId: ORG_ID,
      role: "agent" as never,
      actor: { type: "api_token", id: "tok-1", role: "agent" as never },
      apiTokenId: "tok-1",
      scopes: ["mcp:write"],
    });
  }

    it("above the token ceiling → 429 with Retry-After; handler doesn't run", async () => {
    tokenOk();
    vi.mocked(checkRateLimit).mockResolvedValueOnce({ allowed: false } as never);
    const mod = await import("./route");
    const res = await mod.PATCH(
      patchReq({ title: "Novo título" }, { authorization: "Bearer dsk_abc_def" }),
      params,
    );

    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBeTruthy();
    expect(updateLeadHandler).not.toHaveBeenCalled();
  });

    it("above the organization ceiling → 429; handler doesn't run", async () => {
    tokenOk();
    vi.mocked(checkRateLimit)
      .mockResolvedValueOnce({ allowed: true } as never)
      .mockResolvedValueOnce({ allowed: false } as never);
    const mod = await import("./route");
    const res = await mod.PATCH(
      patchReq({ title: "Novo título" }, { authorization: "Bearer dsk_abc_def" }),
      params,
    );

    expect(res.status).toBe(429);
    expect(updateLeadHandler).not.toHaveBeenCalled();
  });

    it("organization_id in body is ignored: org comes from the TOKEN ROW", async () => {
    tokenOk();
    const mod = await import("./route");
    const res = await mod.PATCH(
      patchReq(
        { title: "Novo título", organization_id: OTHER_ORG },
        { authorization: "Bearer dsk_abc_def" },
      ),
      params,
    );

    expect(res.status).toBeLessThan(300);
    expect(vi.mocked(updateLeadHandler).mock.calls[0]?.[1]).toMatchObject({
      organization_id: ORG_ID,
    });
  });

    it("session path has no ceiling — counter isn't touched", async () => {
    validSession();
    const mod = await import("./route");
    const res = await mod.PATCH(patchReq({ title: "Novo título" }), params);

    expect(res.status).toBeLessThan(300);
    expect(checkRateLimit).not.toHaveBeenCalled();
  });
});

describe("GET /api/v1/leads/[id] — fresh read of the deal page (#4151)", () => {
  /** `select().eq().eq().maybeSingle()` — the one-row read chain. */
  function clientReturning(response: { data: unknown; error: { message: string } | null }) {
    const current = {
      eq: vi.fn(() => current),
      maybeSingle: vi.fn(async () => response),
    };
    vi.mocked(createClient).mockResolvedValue({
      from: () => ({ select: () => current }),
    } as never);
    return current;
  }

  const getReq = () => new NextRequest(`http://localhost/api/v1/leads/${LEAD_ID}`);

    it("uses the same projection as sibling routes: internal proof isn't returned", async () => {
    validSession();
    const current = clientReturning({
      data: {
        id: LEAD_ID,
        updated_at: "2026-11-10T12:00:00.000Z",
        source_metadata: { campanha: "ads", [CHAVE_PROVA_NASCIMENTO_META]: { interno: true } },
      },
      error: null,
    });
    const { GET } = await import("./route");
    const res = await GET(getReq(), params);
    const text = await res.text();

    expect(res.status).toBe(200);
    expect(text).not.toContain(CHAVE_PROVA_NASCIMENTO_META);
    const body = JSON.parse(text) as { data: { updated_at: string; source_metadata: unknown } };
    // Commercial data remains, and so does the OCC rule (the route's purpose).
    expect(body.data.source_metadata).toEqual({ campanha: "ads" });
    expect(body.data.updated_at).toBe("2026-11-10T12:00:00.000Z");
    expect(current.eq).toHaveBeenCalledWith("organization_id", ORG_ID);
  });

    it("database failure → 500 with a generic message, not the error text", async () => {
    validSession();
    clientReturning({ data: null, error: { message: "relation crm_leads segredo-do-banco" } });
    const { GET } = await import("./route");
    const res = await GET(getReq(), params);
    const text = await res.text();

    expect(res.status).toBe(500);
    expect(text).not.toContain("segredo-do-banco");
    expect((JSON.parse(text) as { error: { code: string } }).error.code).toBe("internal_error");
  });

    it("deal that doesn't exist (or belongs to another organization) → 404", async () => {
    validSession();
    clientReturning({ data: null, error: null });
    const { GET } = await import("./route");
    const res = await GET(getReq(), params);

    expect(res.status).toBe(404);
  });
});
