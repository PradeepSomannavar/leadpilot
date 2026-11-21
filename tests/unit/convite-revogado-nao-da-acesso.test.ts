import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const ORG = "33333333-3333-4333-8333-333333333333";
const USUARIO = { id: "11111111-1111-4111-8111-111111111111", email: "revogada@example.com" };

const PAYLOAD = {
  invite_id: "22222222-2222-4222-8222-222222222222",
  email: USUARIO.email,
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
  requireAuth: vi.fn(async () => USUARIO),
  resolveActiveOrg: vi.fn(async () => null),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((destino: string) => {
    throw new Error(`REDIRECT:${destino}`);
  }),
}));

/** O destino do redirect da rota, sem o host — é o que o teste afirma. */
function destino(res: Response): string {
  const u = new URL(res.headers.get("location") ?? "");
  return u.pathname + u.search;
}

describe("porta 2 — /auth/confirm não transforma revogado em dono de tenant", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    vi.resetModules();
    const { createClient } = await import("@/lib/supabase/server");
    vi.mocked(createClient).mockResolvedValue({
      auth: {
        verifyOtp: vi.fn(async () => ({ data: { user: USUARIO }, error: null })),
        exchangeCodeForSession: vi.fn(async () => ({ data: { user: USUARIO }, error: null })),
        getUser: vi.fn(async () => ({ data: { user: null } })),
      },
    } as never);
    const { decidirConviteDoSignup } = await import("@/lib/auth/convite-no-signup");
    vi.mocked(decidirConviteDoSignup).mockReturnValue({
      tipo: "convite",
      token: "tok-revogado",
      payload: PAYLOAD,
    } as never);
    const { modoDeCadastro } = await import("@/lib/auth/politica-de-cadastro");
    vi.mocked(modoDeCadastro).mockResolvedValue("aberto" as never);
  });

  async function confirmar() {
    // O POST do botão "Continuar" é quem gasta o token (o GET só leva à tela).
    const { POST } = await import("@/app/auth/confirm/route");
    return POST(
      new NextRequest("http://localhost:3000/auth/confirm", {
        method: "POST",
        body: new URLSearchParams("type=signup&token_hash=abc"),
        headers: { "content-type": "application/x-www-form-urlencoded" },
      }),
    );
  }

  it("⭐ convite revogado NÃO vira organização própria — a troca silenciosa", async () => {
    const { aplicarConvite } = await import("@/lib/auth/aplicar-convite");
    vi.mocked(aplicarConvite).mockResolvedValue({ ok: false, motivo: "invalid_or_expired" });
    const { ensureTenantForUser } = await import("@/lib/auth/provision");

    const res = await confirmar();

    expect(
      ensureTenantForUser,
      "o convite revogado caiu no provisionamento normal: em vez de barrado, quem foi desconvidado ganhou uma EMPRESA PRÓPRIA dentro da instalação",
    ).not.toHaveBeenCalled();
    expect(destino(res)).toBe("/team/accept-invite/tok-revogado");
  });

  it("⭐ nem numa instalação FECHADA o revogado escapa por outra saída", async () => {
    const { modoDeCadastro } = await import("@/lib/auth/politica-de-cadastro");
    vi.mocked(modoDeCadastro).mockResolvedValue("so_convite" as never);
    const { aplicarConvite } = await import("@/lib/auth/aplicar-convite");
    vi.mocked(aplicarConvite).mockResolvedValue({ ok: false, motivo: "invalid_or_expired" });
    const { ensureTenantForUser } = await import("@/lib/auth/provision");

    const res = await confirmar();

    expect(ensureTenantForUser).not.toHaveBeenCalled();
    expect(destino(res)).toBe("/team/accept-invite/tok-revogado");
  });

  it("convite vivo entra na organização — vacuidade da porta 2", async () => {
    const { aplicarConvite } = await import("@/lib/auth/aplicar-convite");
    vi.mocked(aplicarConvite).mockResolvedValue({ ok: true, membershipId: "m1", mudou: true });

    expect(destino(await confirmar())).toBe("/app");
  });
});

describe("porta 3 — recoverOrganization recusa quem teve o acesso revogado", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    vi.resetModules();
    const { createClient } = await import("@/lib/supabase/server");
    vi.mocked(createClient).mockResolvedValue({
      auth: { getUser: vi.fn(async () => ({ data: { user: USUARIO } })) },
    } as never);
    const { decidirConviteDoSignup } = await import("@/lib/auth/convite-no-signup");
    vi.mocked(decidirConviteDoSignup).mockReturnValue({ tipo: "provisionar" } as never);
    const { modoDeCadastro } = await import("@/lib/auth/politica-de-cadastro");
    vi.mocked(modoDeCadastro).mockResolvedValue("aberto" as never);
    const { acessoFoiRevogado } = await import("@/lib/auth/vinculo-revogado");
    vi.mocked(acessoFoiRevogado).mockResolvedValue(false);
    const { ensureTenantForUser } = await import("@/lib/auth/provision");
    vi.mocked(ensureTenantForUser).mockResolvedValue({ organizationId: ORG } as never);
  });

  it("⭐ vínculo revogado não vira tenant novo pela tela de recuperação", async () => {
    const { acessoFoiRevogado } = await import("@/lib/auth/vinculo-revogado");
    vi.mocked(acessoFoiRevogado).mockResolvedValue(true);
    const { ensureTenantForUser } = await import("@/lib/auth/provision");

    const { recoverOrganization } = await import("@/app/actions/auth/recoverOrganization");
    const r = await recoverOrganization("Empresa da Revogada");

    expect(
      r,
      "quem teve o vínculo retirado por um administrador conseguiu abrir a própria empresa pela tela de recuperação",
    ).toEqual({ ok: false, error: "access_revoked" });
    expect(ensureTenantForUser).not.toHaveBeenCalled();
  });

  it("⭐ instalação fechada também recusa a recuperação — a QUARTA porta", async () => {
    const { modoDeCadastro } = await import("@/lib/auth/politica-de-cadastro");
    vi.mocked(modoDeCadastro).mockResolvedValue("so_convite" as never);
    const { ensureTenantForUser } = await import("@/lib/auth/provision");

    const { recoverOrganization } = await import("@/app/actions/auth/recoverOrganization");
    const r = await recoverOrganization("Empresa de Quem Não Foi Convidado");

    expect(r).toEqual({ ok: false, error: "somente_convite" });
    expect(ensureTenantForUser).not.toHaveBeenCalled();
  });

  it("instalação aberta e acesso íntegro: provisiona — vacuidade da porta 3", async () => {
    // Sem este caso, as duas recusas acima ficariam verdes num código que
    // recusasse TUDO, e a tela de recuperação estaria quebrada sem ninguém ver.
    const { ensureTenantForUser } = await import("@/lib/auth/provision");
    vi.mocked(ensureTenantForUser).mockResolvedValue({ organizationId: ORG } as never);

    const { recoverOrganization } = await import("@/app/actions/auth/recoverOrganization");
    await expect(recoverOrganization("Empresa Legítima")).rejects.toThrow(
      "REDIRECT:/onboarding/welcome",
    );
    expect(ensureTenantForUser).toHaveBeenCalled();
  });
});
