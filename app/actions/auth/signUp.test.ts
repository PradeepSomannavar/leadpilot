import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { modoDeCadastro } from "@/lib/auth/politica-de-cadastro";

const admin = vi.hoisted(() => ({ createUser: vi.fn(), deleteUser: vi.fn(), from: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(() => ({
    auth: { admin: { createUser: admin.createUser, deleteUser: admin.deleteUser } },
    from: admin.from,
  })),
}));

vi.mock("next/headers", () => ({ headers: vi.fn() }));
// Mocked here rather than hitting the database: EVERY sign-up reads the policy,
// and without the mock each case in this file would try a real connection.
vi.mock("@/lib/auth/politica-de-cadastro", () => ({
  modoDeCadastro: vi.fn(async () => "aberto"),
}));
vi.mock("@/lib/instalacao/modulos", () => ({ moduloLigado: vi.fn(async () => false) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  audit: vi.fn(async () => undefined),
}));

const providerSignUp = vi.fn();

/** A new email per case: the `signup` limit is per IP and time window. */
let n = 0;
const entrada = () => ({
  org_name: "Plata Iphones",
  email: `cadastro-${++n}-${Date.now()}@exemplo.test`,
  password: "SenhaForte!2026",
  password_confirm: "SenhaForte!2026",
});

describe("signUp — the screen needs to know whether a session already exists", () => {
  beforeEach(() => {
    vi.resetModules();
    providerSignUp.mockReset();
    vi.mocked(headers).mockResolvedValue({
      // A different IP per case for the same reason as the email.
      get: (k: string) => (k === "x-forwarded-for" ? `198.51.100.${n % 250}` : null),
    } as never);
    vi.mocked(createClient).mockResolvedValue({
      auth: { signUp: providerSignUp },
    } as never);
    vi.mocked(modoDeCadastro).mockResolvedValue("aberto");
  });

  it('"Confirm email" OFF: the provider returns a session → sessao_ativa', async () => {
    // The exact shape GoTrue returns with MAILER_AUTOCONFIRM=true.
    providerSignUp.mockResolvedValue({
      data: { user: { id: "u-1" }, session: { access_token: "tok", refresh_token: "ref" } },
      error: null,
    });

    const { signUp } = await import("./signUp");
    const res = await signUp(entrada());

    expect(res).toEqual({ ok: true, sessao_ativa: true });
  });

  it("CONTROL — with confirmation ON and no session, the email screen is still correct", async () => {
    // Without this case, hardcoded `sessao_ativa: true` would pass and send
    // people who do not yet have a session to recovery.
    providerSignUp.mockResolvedValue({
      data: { user: { id: "u-2" }, session: null },
      error: null,
    });

    const { signUp } = await import("./signUp");
    const res = await signUp(entrada());

    expect(res).toEqual({ ok: true, sessao_ativa: false });
  });

  it("CONTROL — provider rejection is still an error, not a session", async () => {
    providerSignUp.mockResolvedValue({
      data: { user: null, session: null },
      error: { message: "signup disabled", status: 422 },
    });

    const { signUp } = await import("./signUp");
    const res = await signUp(entrada());

    expect(res).toEqual({ ok: false, error: "signup_failed" });
  });

  it("GoTrue without SMTP: \"Error sending confirmation email\" yields `email_indisponivel`, not \"try again\"", async () => {
    // Shape observed on a v1.85.0 VPS with GoTrue pointing to supabase-mail.
    providerSignUp.mockResolvedValue({
      data: { user: null, session: null },
      error: { message: "Error sending confirmation email", status: 500 },
    });

    const { signUp } = await import("./signUp");
    const res = await signUp(entrada());

    expect(res).toEqual({ ok: false, error: "email_indisponivel" });
  });
});

describe("signUp — plan selection with billing enabled", () => {
  const OFFERED = "11111111-1111-4111-8111-111111111111";
  const PADRAO = "22222222-2222-4222-8222-222222222222";

  // APPLY read filters to actual rows: a mock that ignored them would pass even
  // if `.is("arquivado_em", null)` or an `.eq` were removed.
  type PlanRow = { id: string; oferecido_ao_cliente: boolean; padrao_no_cadastro: boolean; arquivado_em: string | null };
  function plans(p: { oferecidos: string[]; padrao: string | null; arquivados?: string[]; erro?: boolean }) {
    const rows: PlanRow[] = [
      ...p.oferecidos.map((id) => ({ id, oferecido_ao_cliente: true, padrao_no_cadastro: id === p.padrao, arquivado_em: null })),
      ...(p.padrao && !p.oferecidos.includes(p.padrao)
        ? [{ id: p.padrao, oferecido_ao_cliente: false, padrao_no_cadastro: true, arquivado_em: null }] : []),
      ...(p.arquivados ?? []).map((id) => ({ id, oferecido_ao_cliente: true, padrao_no_cadastro: true, arquivado_em: "2026-10-01T00:00:00Z" })),
    ];
    admin.from.mockImplementation(() => {
      let filtradas = rows;
      const q = {
        select: vi.fn(() => q),
        is: vi.fn((col: keyof PlanRow, v: unknown) => { filtradas = filtradas.filter((l) => l[col] === v); return q; }),
        eq: vi.fn((col: keyof PlanRow, v: unknown) => { filtradas = filtradas.filter((l) => l[col] === v); return q; }),
        order: vi.fn(async () => (p.erro ? { data: null, error: { code: "57014" } } : {
          data: filtradas.map(({ id }) => ({ id, nome: "Plan", preco_cents: 4990, intervalo: "mes", trial_dias: 0 })), error: null,
        })),
        maybeSingle: vi.fn(async () => ({ data: filtradas[0] ? { id: filtradas[0].id } : null, error: null })),
      };
      return q;
    });
  }

  beforeEach(async () => {
    vi.resetModules();
    providerSignUp.mockReset();
    providerSignUp.mockResolvedValue({ data: { user: { id: "u-plano" }, session: null }, error: null });
    admin.from.mockReset();
    vi.mocked(headers).mockResolvedValue({
      get: (k: string) => (k === "x-forwarded-for" ? `198.51.100.${n % 250}` : null),
    } as never);
    vi.mocked(createClient).mockResolvedValue({ auth: { signUp: providerSignUp } } as never);
    vi.mocked(modoDeCadastro).mockResolvedValue("aberto");
    const { moduloLigado: isModuleEnabled } = await import("@/lib/instalacao/modulos");
    vi.mocked(isModuleEnabled).mockResolvedValue(true);
  });

  const signUpAccount = async (plano?: string) => {
    const { signUp } = await import("./signUp");
    return signUp({ ...entrada(), ...(plano ? { cobranca_plan_id: plano } : {}) });
  };
  const recusa = (motivo: string) => ({ ok: false, error: "validation_error", details: { cobranca_plan_id: [motivo] } });

  it("⭐ an offered plan with no default: rejects sign-up without a selection and creates no account", async () => {
    plans({ oferecidos: [OFFERED], padrao: null });
    expect(await signUpAccount()).toEqual(recusa("plano_obrigatorio"));
    expect(providerSignUp).not.toHaveBeenCalled();
  });

  it("⭐ no plan at all (default or offered): allows sign-up and creates an exempt company", async () => {
    plans({ oferecidos: [], padrao: null });
    expect(await signUpAccount()).toEqual({ ok: true, sessao_ativa: false });
    expect(providerSignUp).toHaveBeenCalledOnce();
  });

  it("with a default plan, allows sign-up without a selection and leaves the plan out of metadata", async () => {
    plans({ oferecidos: [OFFERED], padrao: PADRAO });
    expect(await signUpAccount()).toEqual({ ok: true, sessao_ativa: false });
    expect(providerSignUp.mock.calls[0]?.[0]?.options?.data).not.toHaveProperty("cobranca_plan_id");
  });

  it("an offered plan selection reaches the trigger through metadata", async () => {
    plans({ oferecidos: [OFFERED], padrao: null });
    expect(await signUpAccount(OFFERED)).toEqual({ ok: true, sessao_ativa: false });
    expect(providerSignUp.mock.calls[0]?.[0]?.options?.data).toMatchObject({ cobranca_plan_id: OFFERED });
  });

  it("rejects a selected plan that is not offered as unavailable", async () => {
    plans({ oferecidos: [OFFERED], padrao: PADRAO });
    expect(await signUpAccount(PADRAO)).toEqual(recusa("plano_indisponivel"));
    expect(providerSignUp).not.toHaveBeenCalled();
  });

  it("an ARCHIVED offered and default plan does not count: sign-up proceeds without a plan", async () => {
    const ARCHIVED = "33333333-3333-4333-8333-333333333333";
    plans({ oferecidos: [], padrao: null, arquivados: [ARCHIVED] });
    expect(await signUpAccount()).toEqual({ ok: true, sessao_ativa: false });
    expect(await signUpAccount(ARCHIVED)).toEqual(recusa("plano_indisponivel"));
  });

  it("rejects when reading plans fails instead of creating an account the trigger would block", async () => {
    plans({ oferecidos: [], padrao: null, erro: true });
    expect(await signUpAccount()).toEqual(recusa("plano_obrigatorio"));
    expect(providerSignUp).not.toHaveBeenCalled();
  });
});

describe("signUp — invitation-only installation", () => {
  beforeEach(() => {
    vi.resetModules();
    providerSignUp.mockReset();
    vi.mocked(headers).mockResolvedValue({
      get: (k: string) => (k === "x-forwarded-for" ? `203.0.113.${n % 250}` : null),
    } as never);
    vi.mocked(createClient).mockResolvedValue({
      auth: { signUp: providerSignUp },
    } as never);
    vi.mocked(modoDeCadastro).mockResolvedValue("so_convite");
  });

  it("without an invitation, rejects and does NOT create a provider account", async () => {
    const { signUp } = await import("./signUp");
    const res = await signUp(entrada());

    expect(res).toEqual({ ok: false, error: "somente_convite" });
    expect(providerSignUp).not.toHaveBeenCalled();
  });

  it("CONTROL — a VALID invitation works in closed mode", async () => {
    const { signInviteToken, INVITE_TTL_SECONDS } = await import("@/lib/auth/invite-token");
    const data = entrada();
    const token = signInviteToken({
      invite_id: "00000000-0000-4000-8000-000000000003",
      email: data.email,
      organization_id: "00000000-0000-4000-8000-000000000001",
      role: "agent",
      exp: Math.floor(Date.now() / 1000) + INVITE_TTL_SECONDS,
    });
    providerSignUp.mockResolvedValue({
      data: { user: { id: "u-3" }, session: null },
      error: null,
    });

    const { signUp } = await import("./signUp");
    const res = await signUp(
      {
        full_name: "Convidada da Silva",
        email: data.email,
        password: data.password,
        password_confirm: data.password_confirm,
      },
      token,
    );

    expect(res).toEqual({ ok: true, sessao_ativa: false });
    expect(providerSignUp).toHaveBeenCalled();
  });
});

describe("signUp — invitation with GoTrue public sign-up disabled (#1653)", () => {
  const resend = vi.fn();

  function mockGoTrueWith(disableSignup: boolean) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => ({ disable_signup: disableSignup }) }) as Response),
    );
  }

  async function validInvitation() {
    const { signInviteToken, INVITE_TTL_SECONDS } = await import("@/lib/auth/invite-token");
    const data = entrada();
    const token = signInviteToken({
      invite_id: "00000000-0000-4000-8000-000000000004",
      email: data.email,
      organization_id: "00000000-0000-4000-8000-000000000001",
      role: "agent",
      exp: Math.floor(Date.now() / 1000) + INVITE_TTL_SECONDS,
    });
    return {
      token,
      entrada: {
        full_name: "Convidada da Silva",
        email: data.email,
        password: data.password,
        password_confirm: data.password_confirm,
      },
    };
  }

  beforeEach(() => {
    vi.resetModules();
    providerSignUp.mockReset();
    admin.createUser.mockReset();
    admin.deleteUser.mockReset();
    resend.mockReset();
    vi.mocked(headers).mockResolvedValue({
      get: (k: string) => (k === "x-forwarded-for" ? `192.0.2.${(n % 250) + 1}` : null),
    } as never);
    vi.mocked(createClient).mockResolvedValue({
      auth: { signUp: providerSignUp, resend },
    } as never);
    vi.mocked(modoDeCadastro).mockResolvedValue("so_convite");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("with an invitation, creates the account through the ADMIN API and sends confirmation", async () => {
    mockGoTrueWith(true);
    admin.createUser.mockResolvedValue({ data: { user: { id: "u-9" } }, error: null });
    resend.mockResolvedValue({ error: null });
    const { token, entrada: body } = await validInvitation();

    const { signUp } = await import("./signUp");
    const res = await signUp(body, token);

    expect(res).toEqual({ ok: true, sessao_ativa: false });
    expect(admin.createUser).toHaveBeenCalledWith(
      expect.objectContaining({
        email: body.email,
        email_confirm: false,
        user_metadata: { invite_token: token, full_name: "Convidada da Silva" },
      }),
    );
    expect(resend).toHaveBeenCalledWith(
      expect.objectContaining({ type: "signup", email: body.email }),
    );
    // The path GoTrue rejects when `disable_signup` is enabled is never
    // called: the admin client creates the account.
    expect(providerSignUp).not.toHaveBeenCalled();
  });

  it("CONTROL — with GoTrue open, invitations still use the normal signUp path", async () => {
    mockGoTrueWith(false);
    providerSignUp.mockResolvedValue({ data: { user: { id: "u-10" }, session: null }, error: null });
    const { token, entrada: body } = await validInvitation();

    const { signUp } = await import("./signUp");
    const res = await signUp(body, token);

    expect(res).toEqual({ ok: true, sessao_ativa: false });
    // Behavior does not change for an `aberto` installation (or `so_convite` not
    // yet synchronized): this is the "open stays unchanged" requirement.
    expect(providerSignUp).toHaveBeenCalled();
    expect(admin.createUser).not.toHaveBeenCalled();
  });

  it("CONTROL — with GoTrue closed and no invitation, rejects before anything else", async () => {
    mockGoTrueWith(true);

    const { signUp } = await import("./signUp");
    const res = await signUp(entrada());

    expect(res).toEqual({ ok: false, error: "somente_convite" });
    expect(providerSignUp).not.toHaveBeenCalled();
    expect(admin.createUser).not.toHaveBeenCalled();
  });

  it("failed confirmation email yields `email_indisponivel`, as on the usual path", async () => {
    mockGoTrueWith(true);
    admin.createUser.mockResolvedValue({ data: { user: { id: "u-10" } }, error: null });
    admin.deleteUser.mockResolvedValue({ error: null });
    resend.mockResolvedValue({ error: { message: "Error sending confirmation email", status: 500 } });
    const { token, entrada: body } = await validInvitation();

    const { signUp } = await import("./signUp");
    const res = await signUp(body, token);

    expect(res).toEqual({ ok: false, error: "email_indisponivel" });
  });

  it("an existing account still yields `conta_ja_existe`", async () => {
    mockGoTrueWith(true);
    admin.createUser.mockResolvedValue({
      data: null,
      error: { message: "A user with this email address has already been registered", code: "email_exists", status: 422 },
    });
    const { token, entrada: body } = await validInvitation();

    const { signUp } = await import("./signUp");
    const res = await signUp(body, token);

    expect(res).toEqual({ ok: false, error: "conta_ja_existe" });
  });
});

describe("signUp — carries the sign-up language and time zone through to the company", () => {
  beforeEach(async () => {
    vi.resetModules();
    providerSignUp.mockReset();
    providerSignUp.mockResolvedValue({ data: { user: { id: "u-9" }, session: null }, error: null });
    vi.mocked(headers).mockResolvedValue({
      // A SEPARATE IP range: earlier cases exhaust the limit for some IPs in
      // 198.51.100.0/24, and reusing one would give `rate_limited` by chance.
      get: (k: string) => (k === "x-forwarded-for" ? `203.0.113.${(n % 200) + 20}` : null),
    } as never);
    vi.mocked(createClient).mockResolvedValue({ auth: { signUp: providerSignUp } } as never);
    vi.mocked(modoDeCadastro).mockResolvedValue("aberto");
    // The suite above enables billing without disabling it: keep it off here.
    const { moduloLigado: isModuleEnabled } = await import("@/lib/instalacao/modulos");
    vi.mocked(isModuleEnabled).mockResolvedValue(false);
  });

  function storedData(): Record<string, unknown> {
    const call = providerSignUp.mock.calls[0]?.[0] as { options?: { data?: Record<string, unknown> } };
    return call?.options?.data ?? {};
  }

  it("⭐ saves sanitized hints under dedicated keys, not `locale`, which is a personal preference", async () => {
    const { signUp } = await import("./signUp");
    const res = await signUp(entrada(), undefined, { idioma: "es", fuso: "America/Mexico_City" });
    expect(res).toMatchObject({ ok: true });
    const data = storedData();
    expect(data.idioma_do_cadastro).toBe("es");
    expect(data.fuso_do_cadastro).toBe("America/Mexico_City");
    expect(data).not.toHaveProperty("locale");
    expect(data).not.toHaveProperty("timezone");
  });

  it("drops tampered hints: an unsupported language and a nonexistent time zone", async () => {
    const { signUp } = await import("./signUp");
    await signUp(entrada(), undefined, { idioma: "xx-<script>", fuso: "America/Ciudad de México" });
    const data = storedData();
    expect(data).not.toHaveProperty("idioma_do_cadastro");
    expect(data).not.toHaveProperty("fuso_do_cadastro");
  });
});
