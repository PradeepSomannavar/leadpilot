import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "33333333-3333-4333-8333-333333333333";
const INVITATION = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";

const PAYLOAD = {
  invite_id: INVITATION,
  email: "revogada@example.com",
  organization_id: ORG,
  role: "manager" as const,
  exp: Math.floor(Date.now() / 1000) + 3600,
};

vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: vi.fn(() => true),
}));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ set: vi.fn() })),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/supabase/cookie-secure", () => ({ cookieSecure: () => false }));


const acceptanceRpc = vi.fn(async () => ({ data: { id: "m1", changed: true }, error: null }));

function adminWithInvitation(row: { revoked_at: string | null } | null) {
  const updateChain = () => {
    const c: Record<string, unknown> = {};
    for (const m of ["eq", "is"]) c[m] = () => c;
    c.then = (r: (v: unknown) => unknown) => r({ data: null, error: null });
    return c;
  };
  return {
    from: () => ({
      select: () => {
        const c: Record<string, unknown> = {};
        for (const m of ["eq", "is"]) c[m] = () => c;
        c.maybeSingle = async () => ({ data: row, error: null });
        return c;
      },
      update: updateChain,
    }),
    rpc: acceptanceRpc,
  };
}

async function apply(row: { revoked_at: string | null } | null) {
  const { createAdminClient } = await import("@/lib/supabase/admin");
  vi.mocked(createAdminClient).mockReturnValue(adminWithInvitation(row) as never);
  const { applyInvitation: applyInvitation } = await import("@/lib/auth/apply-invitation");
  return applyInvitation({ userId: USER_ID, payload: PAYLOAD });
}

describe("aplicarConvite queries the ROW, not just the token", () => {
  beforeEach(() => vi.clearAllMocks());

  it("⭐ a REVOKED invitation is rejected and membership is never attempted", async () => {
    const r = await apply({ revoked_at: "2026-09-13T10:00:00Z" });

    expect(
      r,
      "um convite revogado virou vínculo: quem foi desconvidado entra na organização assim mesmo, com o papel que o token carrega",
    ).toEqual({ ok: false, motivo: "invalid_or_expired" });
    expect(
      acceptanceRpc,
      "`fn_accept_team_invite` foi chamada para um convite revogado — a recusa passou a depender inteiramente da função do banco, e a checagem deste módulo não está fazendo nada",
    ).not.toHaveBeenCalled();
  });

  it("a LIVE invitation passes: positive counterpart required to prove the preceding case", async () => {
    const r = await apply({ revoked_at: null });

    expect(
      r.ok,
      "nem o convite vivo passa: a sonda recusa tudo, e o caso da revogação está verde pelo motivo errado",
    ).toBe(true);
    expect(acceptanceRpc).toHaveBeenCalled();
  });

  it("an invitation WITHOUT a row follows the flow: issued before migration 0238", async () => {
    expect((await apply(null)).ok).toBe(true);
  });

  it("database-function refusal (42501) is not membership either", async () => {
    const { createAdminClient } = await import("@/lib/supabase/admin");
    const admin = adminWithInvitation({ revoked_at: null });
    admin.rpc = vi.fn(async () => ({ data: null, error: { code: "42501" } })) as never;
    vi.mocked(createAdminClient).mockReturnValue(admin as never);

    const { applyInvitation: applyInvitation } = await import("@/lib/auth/apply-invitation");
    expect(await applyInvitation({ userId: USER_ID, payload: PAYLOAD })).toEqual({
      ok: false,
      motivo: "invalid_or_expired",
    });
  });

  it("⭐ seat-trigger PT402 becomes limite_do_plano, not expired invitation or 500", async () => {
    const { createAdminClient } = await import("@/lib/supabase/admin");
    const admin = adminWithInvitation({ revoked_at: null });
    admin.rpc = vi.fn(async () => ({
      data: null,
      error: { code: "PT402", message: "limite_do_plano:assentos:3" },
    })) as never;
    vi.mocked(createAdminClient).mockReturnValue(admin as never);

    const { applyInvitation: applyInvitation } = await import("@/lib/auth/apply-invitation");
    expect(await applyInvitation({ userId: USER_ID, payload: PAYLOAD })).toEqual({
      ok: false,
      motivo: "limite_do_plano",
    });
  });
});
