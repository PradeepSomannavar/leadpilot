import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { ESCOPOS_OBRIGATORIOS, ESCOPO_MEET_ESPACO_ABERTO } from "@/lib/agenda/google/oauth";
import type { ActiveOrg, AuthUser } from "@/lib/auth/types";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined), isServiceRoleConfigured: vi.fn(() => true) }));
vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/impersonate/support")>(),
  requireSupportWrite: vi.fn(async () => null),
  authenticatedSessionId: vi.fn(async () => "f2200000-0000-4000-8000-000000000099"),
}));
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

const state = vi.hoisted(() => ({
  settings: undefined as unknown,
  erroDeLeitura: false,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    if (state.erroDeLeitura) throw new Error("não consegui ler o settings");
    return {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: { settings: state.settings }, error: null }),
          }),
        }),
      }),
    };
  },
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

const CONFIGURED = {
  GOOGLE_CALENDAR_CLIENT_ID: "123.apps.googleusercontent.com",
  GOOGLE_CALENDAR_CLIENT_SECRET: "GOCSPX-segredo",
  NEXT_PUBLIC_APP_URL: "https://crm.exemplo",
  INTERNAL_SECRET: "um-segredo-de-instalacao-bem-comprido",
};

async function scopesOfOrder(): Promise<string[]> {
  vi.resetModules();
  const { GET } = await import("@/app/api/v1/agenda/google/connect/route");
  const res = await GET(
    new NextRequest("https://crm.exemplo/api/v1/agenda/google/connect", {
      headers: { "x-request-id": "req-1" },
    }),
  );
  const destination = new URL(res.headers.get("location") ?? "");
  return (destination.searchParams.get("scope") ?? "").split(" ").filter(Boolean);
}

beforeEach(() => {
  vi.mocked(requireRole).mockResolvedValue({ ok: true, user: user, org: orgActive });
  for (const [k, v] of Object.entries(CONFIGURED)) process.env[k] = v;
  state.settings = undefined;
  state.erroDeLeitura = false;
});

describe("GET /agenda/google/connect — escopo opcional do Meet (#2063)", () => {
  it("with option ON, consent asks for meetings.space.created", async () => {
    state.settings = { google_meet_acesso_aberto: true };
    const scopes = await scopesOfOrder();
    expect(scopes).toContain(ESCOPO_MEET_ESPACO_ABERTO);

    for (const required of ESCOPOS_OBRIGATORIOS) expect(scopes).toContain(required);
  });

  it("with the option OFF, the order is exactly as usual", async () => {
    state.settings = {};
    const withoutKey = await scopesOfOrder();
    expect(withoutKey).toEqual([...ESCOPOS_OBRIGATORIOS]);

    state.settings = { google_meet_acesso_aberto: false };
    const disabled = await scopesOfOrder();
    expect(disabled).toEqual([...ESCOPOS_OBRIGATORIOS]);
  });

  it("Failed to read settings: no scope, and without popping up the connect screen", async () => {
    state.erroDeLeitura = true;
    await expect(scopesOfOrder()).resolves.toEqual([...ESCOPOS_OBRIGATORIOS]);
  });
});
