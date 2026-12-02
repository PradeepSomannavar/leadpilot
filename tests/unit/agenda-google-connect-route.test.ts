import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { audit } from "@/lib/audit";
import { fail } from "@/lib/api/wrappers";
import type { ActiveOrg, AuthUser } from "@/lib/auth/types";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined), isServiceRoleConfigured: vi.fn(() => true) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: null, error: null }),
        }),
      }),
    }),
  }),
}));

const ORG = "22222222-2222-4222-8222-222222222222";
const ANA = "11111111-1111-4111-8111-111111111111";

const user: AuthUser = {
  id: ANA,
  email: "ana@clinica.com.br",
  full_name: "Ana",
  avatar_url: null,
  is_platform_admin: false,
  idioma: "en" as const,
  organizations: [{ organization_id: ORG, organization_name: "Clínica", role: "agent" }],
};
const orgActive: ActiveOrg = { orgId: ORG, name: "Clínica", role: "agent" };

function order(): NextRequest {
  return new NextRequest("https://crm.exemplo/api/v1/agenda/google/connect", {
    headers: { "x-request-id": "req-1" },
  });
}

function orderLocal(): NextRequest {
  return new NextRequest("http://localhost:3001/api/v1/agenda/google/connect", {
    headers: { "x-request-id": "req-local", host: "localhost:3001" },
  });
}

async function routeWithEnv(vars: Record<string, string>) {
  vi.resetModules();
  for (const [k, v] of Object.entries(vars)) process.env[k] = v;
  return import("@/app/api/v1/agenda/google/connect/route");
}

const CONFIGURED = {
  GOOGLE_CALENDAR_CLIENT_ID: "123.apps.googleusercontent.com",
  GOOGLE_CALENDAR_CLIENT_SECRET: "GOCSPX-segredo",
  NEXT_PUBLIC_APP_URL: "https://crm.exemplo",
  INTERNAL_SECRET: "um-segredo-de-instalacao-bem-comprido",
};

beforeEach(() => {
  vi.mocked(requireRole).mockResolvedValue({ ok: true, user: user, org: orgActive });
  vi.mocked(audit).mockClear();
});

describe("GET /api/v1/agenda/google/connect", () => {
  it("send to Google consent with offline + consent + select_account + state", async () => {
    const { GET } = await routeWithEnv(CONFIGURED);
    const res = await GET(order());

    expect(res.status).toBe(307);
    const destination = new URL(res.headers.get("location") ?? "");
    expect(destination.origin + destination.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(destination.searchParams.get("access_type")).toBe("offline");
    expect(destination.searchParams.get("prompt")?.split(" ").sort()).toEqual(["consent", "select_account"]);
    expect(destination.searchParams.get("state")).toBeTruthy();
    expect(destination.searchParams.get("login_hint")).toBe("ana@clinica.com.br");
  });

  it("uses localhost as callback when browser opens local installation by localhost", async () => {
    const { GET } = await routeWithEnv({ ...CONFIGURED, NEXT_PUBLIC_APP_URL: "http://192.168.0.21:3001" });
    const res = await GET(orderLocal());
    const destination = new URL(res.headers.get("location") ?? "");
    expect(destination.searchParams.get("redirect_uri")).toBe("http://localhost:3001/api/v1/agenda/google/callback");
  });

  it("the `state` carries the PERSON, not just the organization", async () => {
    const { GET } = await routeWithEnv(CONFIGURED);
    const res = await GET(order());
    const state = new URL(res.headers.get("location") ?? "").searchParams.get("state") ?? "";

    const { verificarEstado: verifyState } = await import("@/lib/agenda/google/estado");
    expect(verifyState(state, { segredo: CONFIGURED.INTERNAL_SECRET, agora: new Date() })).toMatchObject({
      organizationId: ORG,
      userId: ANA,
    });
  });

  it("no key on installation, back to Agenda — never JSON, never 500", async () => {
    const { GET } = await routeWithEnv({ ...CONFIGURED, GOOGLE_CALENDAR_CLIENT_ID: "" });
    const res = await GET(order());
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://crm.exemplo/app/agenda?erro=google_nao_configurado");
  });

  it("keyless installation DOES NOT fill the audit log", async () => {


    const { GET } = await routeWithEnv({ ...CONFIGURED, GOOGLE_CALENDAR_CLIENT_SECRET: "" });
    await GET(order());
    expect(audit).not.toHaveBeenCalled();
  });

  it("short signature secret REFUSE, and the refusal is audited", async () => {
    const { GET } = await routeWithEnv({ ...CONFIGURED, INTERNAL_SECRET: "curto" });
    const res = await GET(order());
    expect(res.headers.get("location")).toBe("https://crm.exemplo/app/agenda?erro=segredo_indisponivel");
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "agenda.google.conexao_falhou" }),
    );
  });

  it("those who don't have paper don't pass, and the answer is the gate — not a redirect", async () => {

    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("forbidden", "sem permissão", 403, { requestId: "req-1" }),
    });
    const { GET } = await routeWithEnv(CONFIGURED);
    const res = await GET(order());
    expect(res.status).toBe(403);
  });

  it("asks for `agent`, which is the same floor that 0177 requires to write commitment", async () => {
    const { GET } = await routeWithEnv(CONFIGURED);
    await GET(order());
    expect(requireRole).toHaveBeenCalledWith("agent", expect.objectContaining({ resource: "calendar_connections" }));
  });
});


vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/impersonate/support")>(),
  requireSupportWrite: vi.fn(async () => null),
  authenticatedSessionId: vi.fn(async () => "f2200000-0000-4000-8000-000000000099"),
}));
