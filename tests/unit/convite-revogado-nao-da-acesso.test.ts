import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const ORG = "33333333-3333-4333-8333-333333333333";
const USER = { id: "11111111-1111-4111-8111-111111111111", email: "revogada@example.com" };

const PAYLOAD = {
  invite_id: "22222222-2222-4222-8222-222222222222",
  email: USER.email,
  organization_id: ORG,
  role: "manager" as const,
  exp: Math.floor(Date.now() / 1000) + 3600,
};

vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: vi.fn(() => true),
}));
vi.mock("@/lib/env", () => ({ env: { NEXT_PUBLIC_APP_URL: "http://localhost:3000" } }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/aplicar-convite", () => ({ aplicarConvite: vi.fn() }));
vi.mock("@/lib/auth/convite-no-signup", () => ({ decidirConviteDoSignup: vi.fn() }));
vi.mock("@/lib/auth/provision", () => ({ ensureTenantForUser: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/politica-de-cadastro", () => ({ modoDeCadastro: vi.fn(async () => "aberto") }));
vi.mock("@/lib/auth/vinculo-revogado", () => ({ acessoFoiRevogado: vi.fn(async () => false) }));
vi.mock("@/lib/auth/rate-limit", () => ({
  authRateLimited: vi.fn(async () => false),
  AUTH_LIMITS: { org_recovery: { tokens: 3, window: "1 h" } },
}));
vi.mock("@/lib/auth/server", () => ({
  requireAuth: vi.fn(async () => USER),
  resolveActiveOrg: vi.fn(async () => null),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((destination: string) => {
    throw new Error(`REDIRECT:${destination}`);
  }),
}));


function destination(response: Response): string {
  const u = new URL(response.headers.get("location") ?? "");
  return u.pathname + u.search;
}

describe("port 2 — /auth/confirm does not turn revoked into tenant owner", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    vi.resetModules();
    const { createClient } = await import("@/lib/supabase/server");
    vi.mocked(createClient).mockResolvedValue({
      auth: {
        verifyOtp: vi.fn(async () => ({ data: { user: USER }, error: null })),
        exchangeCodeForSession: vi.fn(async () => ({ data: { user: USER }, error: null })),
        getUser: vi.fn(async () => ({ data: { user: null } })),
      },
    } as never);
    const { decidirConviteDoSignup: decideInvitationDoSignup } = await import("@/lib/auth/convite-no-signup");
    vi.mocked(decideInvitationDoSignup).mockReturnValue({
      tipo: "convite",
      token: "tok-revogado",
      payload: PAYLOAD,
    } as never);
    const { modoDeCadastro: modoOfRegistration } = await import("@/lib/auth/politica-de-cadastro");
    vi.mocked(modoOfRegistration).mockResolvedValue("aberto" as never);
  });

  async function confirm() {

    const { POST } = await import("@/app/auth/confirm/route");
    return POST(
      new NextRequest("http://localhost:3000/auth/confirm", {
        method: "POST",
        body: new URLSearchParams("type=signup&token_hash=abc"),
        headers: { "content-type": "application/x-www-form-urlencoded" },
      }),
    );
  }

  it("⭐ revoked invitation does NOT become its own organization — the silent exchange", async () => {
    const { aplicarConvite: applyInvitation } = await import("@/lib/auth/aplicar-convite");
    vi.mocked(applyInvitation).mockResolvedValue({ ok: false, motivo: "invalid_or_expired" });
    const { ensureTenantForUser } = await import("@/lib/auth/provision");

    const response = await confirm();

    expect(
      ensureTenantForUser,
      "o convite revogado caiu no provisionamento normal: em vez de barrado, quem foi desconvidado ganhou uma EMPRESA PRÓPRIA dentro da instalação",
    ).not.toHaveBeenCalled();
    expect(destination(response)).toBe("/team/accept-invite/tok-revogado");
  });

  it("⭐ not even in a CLOSED installation does the revoked escape through another exit", async () => {
    const { modoDeCadastro: modoOfRegistration } = await import("@/lib/auth/politica-de-cadastro");
    vi.mocked(modoOfRegistration).mockResolvedValue("so_convite" as never);
    const { aplicarConvite: applyInvitation } = await import("@/lib/auth/aplicar-convite");
    vi.mocked(applyInvitation).mockResolvedValue({ ok: false, motivo: "invalid_or_expired" });
    const { ensureTenantForUser } = await import("@/lib/auth/provision");

    const response = await confirm();

    expect(ensureTenantForUser).not.toHaveBeenCalled();
    expect(destination(response)).toBe("/team/accept-invite/tok-revogado");
  });

  it("live invitation enters organization — port 2 void", async () => {
    const { aplicarConvite: applyInvitation } = await import("@/lib/auth/aplicar-convite");
    vi.mocked(applyInvitation).mockResolvedValue({ ok: true, membershipId: "m1", mudou: true });

    expect(destination(await confirm())).toBe("/app");
  });
});

describe("port 3 — recoverOrganization refuses anyone who has had access revoked", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    vi.resetModules();
    const { createClient } = await import("@/lib/supabase/server");
    vi.mocked(createClient).mockResolvedValue({
      auth: { getUser: vi.fn(async () => ({ data: { user: USER } })) },
    } as never);
    const { decidirConviteDoSignup: decideInvitationDoSignup } = await import("@/lib/auth/convite-no-signup");
    vi.mocked(decideInvitationDoSignup).mockReturnValue({ tipo: "provisionar" } as never);
    const { modoDeCadastro: modoOfRegistration } = await import("@/lib/auth/politica-de-cadastro");
    vi.mocked(modoOfRegistration).mockResolvedValue("aberto" as never);
    const { acessoFoiRevogado: accessWasRepealed } = await import("@/lib/auth/vinculo-revogado");
    vi.mocked(accessWasRepealed).mockResolvedValue(false);
    const { ensureTenantForUser } = await import("@/lib/auth/provision");
    vi.mocked(ensureTenantForUser).mockResolvedValue({ organizationId: ORG } as never);
  });

  it("⭐ revoked link does not become a new tenant via the recovery screen", async () => {
    const { acessoFoiRevogado: accessWasRepealed } = await import("@/lib/auth/vinculo-revogado");
    vi.mocked(accessWasRepealed).mockResolvedValue(true);
    const { ensureTenantForUser } = await import("@/lib/auth/provision");

    const { recoverOrganization } = await import("@/app/actions/auth/recoverOrganization");
    const r = await recoverOrganization("Empresa da Revogada");

    expect(
      r,
      "quem teve o vínculo retirado por um administrador conseguiu abrir a própria empresa pela tela de recuperação",
    ).toEqual({ ok: false, error: "access_revoked" });
    expect(ensureTenantForUser).not.toHaveBeenCalled();
  });

  it("⭐ closed installation also refuses recovery — the FOURTH door", async () => {
    const { modoDeCadastro: modoOfRegistration } = await import("@/lib/auth/politica-de-cadastro");
    vi.mocked(modoOfRegistration).mockResolvedValue("so_convite" as never);
    const { ensureTenantForUser } = await import("@/lib/auth/provision");

    const { recoverOrganization } = await import("@/app/actions/auth/recoverOrganization");
    const r = await recoverOrganization("Empresa de Quem Não Foi Convidado");

    expect(r).toEqual({ ok: false, error: "somente_convite" });
    expect(ensureTenantForUser).not.toHaveBeenCalled();
  });

  it("open installation and healthy access: provision — port 3 empty", async () => {


    const { ensureTenantForUser } = await import("@/lib/auth/provision");
    vi.mocked(ensureTenantForUser).mockResolvedValue({ organizationId: ORG } as never);

    const { recoverOrganization } = await import("@/app/actions/auth/recoverOrganization");
    await expect(recoverOrganization("Empresa Legítima")).rejects.toThrow(
      "REDIRECT:/onboarding/welcome",
    );
    expect(ensureTenantForUser).toHaveBeenCalled();
  });
});
