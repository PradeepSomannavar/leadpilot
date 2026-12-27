import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { isPublicPath } from "@/lib/auth/public-paths";
import { requireRole } from "@/lib/auth/require-role";
import type { AuthUser } from "@/lib/auth/types";
import { McpAuthError } from "@/lib/mcp/auth";

import { resolveAuthDual } from "./auth-dual";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => ({ session: true })) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({ admin: true })) }));

vi.mock("@/lib/mcp/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/mcp/auth")>("@/lib/mcp/auth");
  return { ...actual, validateBearerToken: vi.fn() };
});
const { validateBearerToken } = await import("@/lib/mcp/auth");

const TOKEN_ORG = "22222222-2222-4222-8222-222222222222";
const SESSION_ORG = "33333333-3333-4333-8333-333333333333";
const USER_ID = "11111111-1111-4111-8111-111111111111";

const OPTIONS = {
  requestId: "req-1",
  resource: "messages",
  role: "agent" as const,
  scope: "mcp:write",
};

function req(headers?: HeadersInit) {
  return new NextRequest("http://localhost/api/v1/messages", { method: "POST", headers });
}

function validSession(): void {
  const user: AuthUser = {
    id: USER_ID,
    email: "a@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [
      { organization_id: SESSION_ORG, organization_name: "Org", role: "agent" },
    ],
  } as AuthUser;
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user,
    org: { orgId: SESSION_ORG, role: "agent" },
  } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("resolveAuthDual", () => {
  it("on the token branch, org comes from the token, not the body", async () => {
    vi.mocked(validateBearerToken).mockResolvedValue({
      organizationId: TOKEN_ORG,
      scopes: ["mcp:read", "mcp:write"],
      role: "agent",
      actor: { type: "api_token", id: "tok-1" },
    } as never);

    const r = await resolveAuthDual(req({ authorization: "Bearer dsk_abc" }), OPTIONS);

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.organizationId).toBe(TOKEN_ORG);
    expect(r.via).toBe("token");

    expect(requireRole).not.toHaveBeenCalled();
  });

  it("rejects a read token on a write route", async () => {
    vi.mocked(validateBearerToken).mockResolvedValue({
      organizationId: TOKEN_ORG,
      scopes: ["mcp:read"],
      role: "agent",
      actor: { type: "api_token", id: "tok-1" },
    } as never);

    const r = await resolveAuthDual(req({ authorization: "Bearer dsk_abc" }), OPTIONS);

    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.response.status).toBe(403);
  });

  it("an invalid token closes with 401 without falling back to session", async () => {
    vi.mocked(validateBearerToken).mockRejectedValue(
      new McpAuthError(-32001, 401, "Token inválido."),
    );

    const r = await resolveAuthDual(req({ authorization: "Bearer dsk_ruim" }), OPTIONS);

    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.response.status).toBe(401);
    expect(requireRole).not.toHaveBeenCalled();
  });

  it("a suspended-org token returns 403 org_suspended", async () => {
    vi.mocked(validateBearerToken).mockRejectedValue(new McpAuthError(-32002, 403, "Organization suspended.", "org_suspended"));
    const r = await resolveAuthDual(req({ authorization: "Bearer dsk_x_y" }), OPTIONS);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.response.status).toBe(403);
      expect((await r.response.json()).error.code).toBe("org_suspended");
    }
  });

  it("without Authorization, uses the session", async () => {
    validSession();

    const r = await resolveAuthDual(req(), OPTIONS);

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.organizationId).toBe(SESSION_ORG);
    expect(r.via).toBe("session");
    expect(validateBearerToken).not.toHaveBeenCalled();
  });

  it("the token branch returns scopes and token-row id", async () => {
    vi.mocked(validateBearerToken).mockResolvedValue({
      organizationId: TOKEN_ORG,
      scopes: ["mcp:write", "messages:on_behalf"],
      role: "agent",
      apiTokenId: "tok-1",
      actor: { type: "api_token", id: "tok-1" },
    } as never);

    const r = await resolveAuthDual(req({ authorization: "Bearer dsk_abc" }), OPTIONS);

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.scopes).toContain("messages:on_behalf");
    expect(r.apiTokenId).toBe("tok-1");
  });

  it("session carries no scopes: scope-conditioned fields remain closed for the screen", async () => {
    validSession();

    const r = await resolveAuthDual(req(), OPTIONS);

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.scopes).toBeUndefined();
    expect(r.apiTokenId).toBeUndefined();
  });
});

describe("send paths pass through the proxy", () => {


  it("allows the three send routes", () => {
    expect(isPublicPath("/api/v1/messages")).toBe(true);
    expect(isPublicPath("/api/v1/conversations/open-with-contact")).toBe(true);

    expect(isPublicPath("/api/v1/conversations/abc-123/media")).toBe(true);
  });

  it("allows AI/follow-up/calendar configuration routes (issue #1875)", () => {
    expect(isPublicPath("/api/v1/ai/followup-flows")).toBe(true);
    expect(isPublicPath("/api/v1/ai/followup-flows/from-model")).toBe(true);
    expect(isPublicPath("/api/v1/ai/agents")).toBe(true);
    expect(
      isPublicPath("/api/v1/ai/agents/11111111-1111-4111-8111-111111111111/versions"),
    ).toBe(true);
    expect(isPublicPath("/api/v1/prospecting")).toBe(true);
    expect(isPublicPath("/api/v1/agenda/tipos")).toBe(true);
  });

  it("allows agent version, publication and testing (issue #2052)", () => {
    const AGENT = "11111111-1111-4111-8111-111111111111";
    const VERSION = "22222222-2222-4222-8222-222222222222";
    expect(isPublicPath(`/api/v1/ai/agents/${AGENT}`)).toBe(true);
    expect(isPublicPath(`/api/v1/ai/agents/${AGENT}/publish`)).toBe(true);
    expect(isPublicPath(`/api/v1/ai/agents/${AGENT}/versions/${VERSION}`)).toBe(true);
    expect(isPublicPath(`/api/v1/ai/agents/${AGENT}/versions/${VERSION}/test`)).toBe(true);


    expect(isPublicPath("/api/v1/ai/agents/assignable")).toBe(false);
    expect(isPublicPath("/api/v1/ai/agents/abc")).toBe(false);
    expect(isPublicPath(`/api/v1/ai/agents/${AGENT}/pause`)).toBe(false);
    expect(isPublicPath(`/api/v1/ai/agents/${AGENT}/versions/${VERSION}/rollback`)).toBe(false);
    expect(isPublicPath(`/api/v1/ai/agents/${AGENT}/versions/`)).toBe(false);
  });

  it("does not include session-only sibling routes (issue #1875)", () => {

    expect(isPublicPath("/api/v1/ai/followup-flows/123/publish")).toBe(false);
    expect(isPublicPath("/api/v1/ai/followup-flows/123/duplicate")).toBe(false);
    expect(isPublicPath("/api/v1/ai/followup-flows/123")).toBe(false);
    expect(isPublicPath("/api/v1/ai/followup-flows/xpto")).toBe(false);

    expect(isPublicPath("/api/v1/ai/agents/assignable")).toBe(false);
    expect(isPublicPath("/api/v1/ai/agents/abc/versions")).toBe(false);

    expect(isPublicPath("/api/v1/prospecting/agents")).toBe(false);
    expect(isPublicPath("/api/v1/prospecting/agents/chat")).toBe(false);

    expect(isPublicPath("/api/v1/agenda/tipos/reativar")).toBe(false);
  });

  it("does not include subpaths without Bearer support", () => {
    expect(isPublicPath("/api/v1/messages/alguma-mensagem")).toBe(false);
    expect(isPublicPath("/api/v1/conversations/alguma-conversa")).toBe(false);

    expect(isPublicPath("/api/v1/conversations/abc-123/notes")).toBe(false);
    expect(isPublicPath("/api/v1/conversations/abc-123/media/extra")).toBe(false);
  });
});
