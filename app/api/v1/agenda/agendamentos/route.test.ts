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
import {
  alterarAgendamentoHandler,
  cancelarAgendamentoHandler,
  marcarAgendamentoHandler,
} from "./_handler";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("./_handler", () => ({
  marcarAgendamentoHandler: vi.fn(async () => ({ id: "ag-1", status: "pending" })),
  alterarAgendamentoHandler: vi.fn(),
  cancelarAgendamentoHandler: vi.fn(),
}));

vi.mock("@/lib/mcp/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/mcp/auth")>("@/lib/mcp/auth");
  return { ...actual, validateBearerToken: vi.fn() };
});

// Must come AFTER the vi.mock above — this gets the mocked validateBearerToken.
const { validateBearerToken } = await import("@/lib/mcp/auth");

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const EVENT_TYPE_ID = "44444444-4444-4444-8444-444444444444";

const OTHER_ORG = "99999999-9999-4999-8999-999999999999";
const FAKE_SESSION_CLIENT = { session: true } as never;
const FAKE_ADMIN_CLIENT = { admin: true } as never;

const BODY = { event_type_id: EVENT_TYPE_ID, starts_at: "2026-10-06T14:00:00-03:00" };

function postReq(body: unknown = BODY, headers?: HeadersInit): NextRequest {
  return new NextRequest("http://localhost/api/v1/agenda/agendamentos", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json", ...headers },
  });
}

function sessionIsValid(): void {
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

describe("POST /api/v1/agenda/agendamentos — browser session", () => {
  it("valid session → 201, creates the appointment (cookie client, USER actor)", async () => {
    sessionIsValid();
    const { POST } = await import("./route");
    const res = await POST(postReq());

    expect(res.status).toBe(201);
    expect(vi.mocked(marcarAgendamentoHandler).mock.calls[0]?.[0]).toBe(FAKE_SESSION_CLIENT);
    expect(vi.mocked(marcarAgendamentoHandler).mock.calls[0]?.[1]).toMatchObject({
      organization_id: ORG_ID,
      actor: { type: "user", id: USER_ID },
    });
  });

  it("no session and no Bearer → 401, forwards requireRole's response", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("unauthenticated", "Auth required.", 401, {}),
    } as never);
    const { POST } = await import("./route");
    const res = await POST(postReq());

    expect(res.status).toBe(401);
    expect(marcarAgendamentoHandler).not.toHaveBeenCalled();
  });
});

describe("POST /api/v1/agenda/agendamentos — Bearer (process monitoring)", () => {
  // `ai_operator` by default: this is the role required by MCP calendar write
  // tools, and the route requires the SAME role from the token (see "agent token → 403").
  function tokenOk(over: Partial<{ organizationId: string; scopes: string[]; role: string }> = {}) {
    vi.mocked(validateBearerToken).mockResolvedValue({
      organizationId: over.organizationId ?? ORG_ID,
      role: (over.role ?? "ai_operator") as never,
      // A server token WITHOUT the `actor:ai_agent` scope becomes `api_token`
      // (`lib/mcp/auth.ts`, `deriveActor`) — this is what n8n would actually use.
      actor: { type: "api_token", id: "tok-1", role: (over.role ?? "ai_operator") as never },
      apiTokenId: "tok-1",
      scopes: over.scopes ?? ["mcp:write"],
    });
  }

  it("ai_operator token (the role used by calendar MCP tools) with mcp:write → 201, TOKEN organization, api_token actor (admin client)", async () => {
    tokenOk({ organizationId: ORG_ID });
    const { POST } = await import("./route");
    const res = await POST(postReq(BODY, { authorization: "Bearer dsk_abc_def" }));

    expect(res.status).toBe(201);
    expect(requireRole).not.toHaveBeenCalled();
    expect(vi.mocked(marcarAgendamentoHandler).mock.calls[0]?.[0]).toBe(FAKE_ADMIN_CLIENT);
    expect(vi.mocked(marcarAgendamentoHandler).mock.calls[0]?.[1]).toMatchObject({
      organization_id: ORG_ID,
      actor: { type: "api_token", id: "tok-1" },
    });
  });

  it("an `agent` token (the role every screen-created token starts with) → 403 for all THREE verbs; handler does not run", async () => {
    tokenOk({ role: "agent" });
    const { POST, PATCH, DELETE } = await import("./route");
    const auth = { authorization: "Bearer dsk_abc_def" };
    const ID = "55555555-5555-4555-8555-555555555555";
    const responses = [
      await POST(postReq(BODY, auth)),
      await PATCH(
        new NextRequest("http://localhost/api/v1/agenda/agendamentos", {
          method: "PATCH",
          body: JSON.stringify({ id: ID, notes: "x" }),
          headers: { "content-type": "application/json", ...auth },
        }),
      ),
      await DELETE(
        new NextRequest("http://localhost/api/v1/agenda/agendamentos", {
          method: "DELETE",
          body: JSON.stringify({ id: ID, reason: "desmarcado pelo tribunal" }),
          headers: { "content-type": "application/json", ...auth },
        }),
      ),
    ];

    expect(responses.map((r) => r.status)).toEqual([403, 403, 403]);
    expect(marcarAgendamentoHandler).not.toHaveBeenCalled();
    expect(alterarAgendamentoHandler).not.toHaveBeenCalled();
    expect(cancelarAgendamentoHandler).not.toHaveBeenCalled();
  });

  it("invalid/revoked Bearer → 401, no handler call", async () => {
    vi.mocked(validateBearerToken).mockRejectedValue(
      new McpAuthError(-32001, 401, "Token not recognized."),
    );
    const { POST } = await import("./route");
    const res = await POST(postReq(BODY, { authorization: "Bearer dsk_xxx_yyy" }));

    expect(res.status).toBe(401);
    expect(marcarAgendamentoHandler).not.toHaveBeenCalled();
  });

  it("valid Bearer WITHOUT mcp:write scope → 403, no handler call", async () => {
    tokenOk({ scopes: ["mcp:read"] });
    const { POST } = await import("./route");
    const res = await POST(postReq(BODY, { authorization: "Bearer dsk_abc_def" }));

    expect(res.status).toBe(403);
    expect(marcarAgendamentoHandler).not.toHaveBeenCalled();
  });
});

describe("POST /api/v1/agenda/agendamentos — reachable without a cookie (proxy)", () => {
  it("is in PUBLIC_PATHS — otherwise the proxy blocks Bearer before the route can decide", () => {
    expect(isPublicPath("/api/v1/agenda/agendamentos")).toBe(true);
  });
});

describe("POST /api/v1/agenda/agendamentos — Bearer write limit", () => {
  function tokenOk(): void {
    vi.mocked(validateBearerToken).mockResolvedValue({
      organizationId: ORG_ID,
      role: "ai_operator" as never,
      actor: { type: "api_token", id: "tok-1", role: "ai_operator" as never },
      apiTokenId: "tok-1",
      scopes: ["mcp:write"],
    });
  }

  it("over the token limit → 429 with Retry-After; handler does not run", async () => {
    tokenOk();
    vi.mocked(checkRateLimit).mockResolvedValueOnce({ allowed: false } as never);
    const mod = await import("./route");
    const res = await mod.POST(postReq(BODY, { authorization: "Bearer dsk_abc_def" }));

    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBeTruthy();
    expect(marcarAgendamentoHandler).not.toHaveBeenCalled();
  });

  it("over the organization limit → 429; handler does not run", async () => {
    tokenOk();
    vi.mocked(checkRateLimit)
      .mockResolvedValueOnce({ allowed: true } as never)
      .mockResolvedValueOnce({ allowed: false } as never);
    const mod = await import("./route");
    const res = await mod.POST(postReq(BODY, { authorization: "Bearer dsk_abc_def" }));

    expect(res.status).toBe(429);
    expect(marcarAgendamentoHandler).not.toHaveBeenCalled();
  });

  it("organization_id in the body is ignored: the organization comes from the TOKEN ROW", async () => {
    tokenOk();
    const mod = await import("./route");
    const res = await mod.POST(
      postReq({ ...BODY, organization_id: OTHER_ORG }, { authorization: "Bearer dsk_abc_def" }),
    );

    expect(res.status).toBeLessThan(300);
    expect(vi.mocked(marcarAgendamentoHandler).mock.calls[0]?.[1]).toMatchObject({
      organization_id: ORG_ID,
    });
  });

  it("session requests have no limit — the counter is not touched", async () => {
    sessionIsValid();
    const mod = await import("./route");
    const res = await mod.POST(postReq(BODY));

    expect(res.status).toBeLessThan(300);
    expect(checkRateLimit).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/v1/agenda/agendamentos — edit the title (#3776)", () => {
  const ID = "66666666-6666-4666-8666-666666666666";

  function patchReq(body: unknown): NextRequest {
    return new NextRequest("http://localhost/api/v1/agenda/agendamentos", {
      method: "PATCH",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    });
  }

  it("only `title` → 200, and the handler receives the TRIMMED title", async () => {
    sessionIsValid();
    vi.mocked(alterarAgendamentoHandler).mockResolvedValue({ id: ID, title: "Follow-up" });
    const { PATCH } = await import("./route");

    const res = await PATCH(patchReq({ id: ID, title: "  Retorno  " }));

    expect(res.status).toBe(200);
    expect(vi.mocked(alterarAgendamentoHandler).mock.calls[0]?.[2]).toEqual({
      id: ID,
      title: "Follow-up",
    });
  });

  it("`title: \"\"` → 422 with the FIELD-specific rejection, never \"provide at least one field\"", async () => {
    sessionIsValid();
    const { PATCH } = await import("./route");

    const res = await PATCH(patchReq({ id: ID, title: "" }));
    const body = (await res.json()) as {
      error?: { message?: string; details?: Record<string, string[]> };
    };

    expect(res.status).toBe(422);
    expect(alterarAgendamentoHandler).not.toHaveBeenCalled();
    expect(body.error?.details?.title).toEqual(["The appointment title can't be empty."]);
    expect(JSON.stringify(body)).not.toContain("Informe pelo menos um campo");
  });

  it("a `title` made only of spaces is ALSO empty — it does not become a three-space title", async () => {
    sessionIsValid();
    const { PATCH } = await import("./route");

    const res = await PATCH(patchReq({ id: ID, title: "   " }));

    expect(res.status).toBe(422);
    expect(alterarAgendamentoHandler).not.toHaveBeenCalled();
  });

  it("no fields is still rejected — and the handler does not run", async () => {
    sessionIsValid();
    const { PATCH } = await import("./route");

    const res = await PATCH(patchReq({ id: ID }));
    const body = (await res.json()) as { error?: { details?: Record<string, unknown> } };

    expect(res.status).toBe(422);
    expect(alterarAgendamentoHandler).not.toHaveBeenCalled();
    expect(body.error?.details).toEqual({});
  });
});

describe("GET /api/v1/agenda/agendamentos — remains session-only", () => {
  it("valid Bearer without a session → 401, and the token is not queried", async () => {
    vi.mocked(validateBearerToken).mockResolvedValue({
      organizationId: ORG_ID,
      role: "admin" as never,
      actor: { type: "api_token", id: "tok-1", role: "admin" as never },
      apiTokenId: "tok-1",
      scopes: ["mcp:read", "mcp:write"],
    });
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("unauthenticated", "Auth required.", 401, {}),
    } as never);
    const { GET } = await import("./route");
    const res = await GET(
      new NextRequest(
        "http://localhost/api/v1/agenda/agendamentos?de=2026-10-01T00:00:00Z&ate=2026-10-08T00:00:00Z",
        { method: "GET", headers: { authorization: "Bearer dsk_abc_def" } },
      ),
    );

    expect(res.status).toBe(401);
    expect(validateBearerToken).not.toHaveBeenCalled();
    expect(createAdminClient).not.toHaveBeenCalled();
  });
});
