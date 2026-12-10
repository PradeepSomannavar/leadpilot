import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const admin = vi.hoisted(() => ({
  createUser: vi.fn(),
  deleteUser: vi.fn(),
  resend: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(() => ({ auth: { admin: { createUser: admin.createUser, deleteUser: admin.deleteUser } } })),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const invitation = async () => await import("./invitation-in-gotrue");

function respondSettings(body: unknown, ok = true) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok, json: async () => body }) as Response),
  );
}

const input = {
  email: "convidada@exemplo.test",
  password: "SenhaForte!2026",
  inviteToken: "token-assinado-do-convite",
  fullName: "Convidada da Silva",
  emailRedirectTo: "https://crm.exemplo.test/auth/confirm?type=signup",
};

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("lerConfigPublicaDoGoTrue", () => {
  it("a trailing Supabase URL slash does not become //auth (gateway 404)", async () => {
    vi.resetModules();
    vi.doMock("@/lib/env", () => ({
      env: { NEXT_PUBLIC_SUPABASE_URL: "https://sb.exemplo.test/", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon" },
    }));
    try {
      respondSettings({ disable_signup: true });
      const { readGoTruePublicConfig: readPublicGoTrueConfig } = await invitation();
      await readPublicGoTrueConfig();
      expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe("https://sb.exemplo.test/auth/v1/settings");
    } finally {
      vi.doUnmock("@/lib/env");
      vi.resetModules();
    }
  });

  it("reads disable_signup from the public endpoint", async () => {
    respondSettings({ disable_signup: true, mailer_autoconfirm: false });
    await expect((await invitation()).readGoTruePublicConfig()).resolves.toEqual({ disable_signup: true });
  });

  it("open signup is false, not an absent response", async () => {
    respondSettings({ disable_signup: false });
    await expect((await invitation()).readGoTruePublicConfig()).resolves.toEqual({ disable_signup: false });
  });

  it("network downtime → null, never throws during signup", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    await expect((await invitation()).readGoTruePublicConfig()).resolves.toBeNull();
  });

  it("a response without the field → null: unknown does not mean open", async () => {
    respondSettings({ external: {} });
    await expect((await invitation()).readGoTruePublicConfig()).resolves.toBeNull();
  });

  it("GoTrue HTTP 500 → null", async () => {
    respondSettings({ disable_signup: true }, false);
    await expect((await invitation()).readGoTruePublicConfig()).resolves.toBeNull();
  });
});

describe("criarContaDeConvite", () => {
  beforeEach(() => {
    vi.mocked(createClient).mockResolvedValue({ auth: { resend: admin.resend } } as never);
  });

  it("creates through the admin API with invitation in user_metadata and sends email", async () => {
    admin.createUser.mockResolvedValue({ data: { user: { id: "u-1" } }, error: null });
    admin.resend.mockResolvedValue({ error: null });

    const r = await (await invitation()).createInvitationAccount(input);

    expect(r).toEqual({ ok: true, sessao_ativa: false });
    // `email_confirm: false` é o que mantém a prova de caixa postal: a conta
    // só ativa pelo e-mail que chega NO ENDEREÇO DO CONVITE.
    expect(admin.createUser).toHaveBeenCalledWith({
      email: input.email,
      password: input.password,
      email_confirm: false,
      user_metadata: { invite_token: input.inviteToken, full_name: input.fullName },
    });


    expect(admin.resend).toHaveBeenCalledWith({
      type: "signup",
      email: input.email,
      options: { emailRedirectTo: input.emailRedirectTo },
    });
  });

  it("an existing account → conta_ja_existe, not infrastructure failure", async () => {
    admin.createUser.mockResolvedValue({
      data: null,
      error: { message: "A user with this email address has already been registered", code: "email_exists", status: 422 },
    });

    const r = await (await invitation()).createInvitationAccount(input);

    expect(r).toEqual({ ok: false, motivo: "conta_ja_existe" });
    expect(admin.resend).not.toHaveBeenCalled();
  });

  it("unsent confirmation email DELETES the account and returns an error", async () => {
    admin.createUser.mockResolvedValue({ data: { user: { id: "u-2" } }, error: null });
    admin.resend.mockResolvedValue({ error: { message: "smtp indisponível", status: 500 } });
    admin.deleteUser.mockResolvedValue({ error: null });

    const r = await (await invitation()).createInvitationAccount(input);

    expect(r).toEqual({ ok: false, motivo: "email_de_confirmacao_falhou", detalhe: "smtp indisponível" });
    expect(admin.deleteUser).toHaveBeenCalledWith("u-2");
  });

  it("GoTrue 429 becomes rate_limited like the existing path", async () => {
    admin.createUser.mockResolvedValue({
      data: null,
      error: { message: "rate limit exceeded", status: 429 },
    });

    const r = await (await invitation()).createInvitationAccount(input);

    expect(r).toEqual({ ok: false, motivo: "rate_limited" });
  });
});
