import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type AnswerGoTrue = { error: { message: string; status?: number } | null };
type RowSmtp = {
  smtp_host: string | null;
  smtp_port: number;
  smtp_security: "starttls";
  smtp_username: string | null;
  smtp_password_encrypted: string | null;
  from_email: string | null;
  from_name: string | null;
};
type AnswerDatabase =
  | { data: RowSmtp | null; error: null }
  | { data: null; error: { message: string } }
  | "lanca";

const ROW_WITH_SMTP: RowSmtp = {
  smtp_host: "smtp.revenda.com.br",
  smtp_port: 587,
  smtp_security: "starttls",
  smtp_username: "nao-responda@revenda.com.br",
  smtp_password_encrypted: null,
  from_email: "nao-responda@revenda.com.br",
  from_name: "Revenda",
};

const state = {
  banco: { data: null, error: null } as AnswerDatabase,
  envSmtpHost: "",
  envSmtpFrom: "",
  limitado: false,
  resend: false,
  resposta: { error: null } as AnswerGoTrue,
  chamouGoTrue: 0,
};

vi.mock("next/headers", () => ({ headers: async () => ({ get: () => null }) }));
vi.mock("@/lib/env", () => ({
  env: {
    NEXT_PUBLIC_APP_URL: "https://crm.revenda.test",
    get SMTP_HOST() {
      return state.envSmtpHost;
    },
    SMTP_PORT: 587,
    SMTP_SECURITY: "starttls",
    SMTP_USERNAME: "",
    SMTP_PASSWORD: "",
    get SMTP_FROM_EMAIL() {
      return state.envSmtpFrom;
    },
    SMTP_FROM_NAME: "",
  },
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => {
            if (state.banco === "lanca") throw new Error("conexão recusada");
            return state.banco;
          },
        }),
      }),
    }),
  }),
}));
vi.mock("@/lib/email/resend", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  isEmailConfigured: async () => state.resend,
}));
vi.mock("@/lib/webhooks/secrets", () => ({
  decryptWebhookSecret: async () => "",
  encryptWebhookSecret: async () => "",
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      resetPasswordForEmail: async () => {
        state.chamouGoTrue += 1;
        return state.resposta;
      },
    },
  }),
}));
vi.mock("@/lib/audit", () => ({
  audit: async () => {},
  hashEmail: (email: string) => `hash:${email}`,
}));
vi.mock("@/lib/auth/rate-limit", () => ({
  authRateLimited: async () => state.limitado,
  AUTH_LIMITS: { reset: { ip: 30, id: 3, windowSec: 3600 } },
}));

const { requestPasswordReset } = await import("@/app/actions/auth/requestPasswordReset");

const EMAIL = "dono@revenda.test";
const failureDoGoTrue = (status?: number) => ({
  error: { message: "Error sending recovery email", status },
});

beforeEach(() => {
  state.banco = { data: null, error: null };
  state.envSmtpHost = "";
  state.envSmtpFrom = "";
  state.limitado = false;
  state.resend = false;
  state.resposta = { error: null };
  state.chamouGoTrue = 0;
  vi.stubEnv("SINGLE_SERVER", "1");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("single-server WITHOUT SMTP in CRM", () => {
  it.each([
    ["200 (e-mail sem conta)", { error: null }],
    ["500 (e-mail com conta)", failureDoGoTrue(500)],
  ] as const)(
    "⭐ responds smtp_not_configured without calling GoTrue — GoTrue would respond %s",
    async (_, answer) => {
      state.resposta = answer;

      const r = await requestPasswordReset({ email: EMAIL });

      expect(r).toEqual({ ok: false, error: "smtp_not_configured" });
      expect(state.chamouGoTrue).toBe(0);
    },
  );

  it("host WITHOUT sender does not count as SMTP (same rule as kit)", async () => {
    state.banco = { data: { ...ROW_WITH_SMTP, from_email: null }, error: null };

    const r = await requestPasswordReset({ email: EMAIL });

    expect(r).toEqual({ ok: false, error: "smtp_not_configured" });
    expect(state.chamouGoTrue).toBe(0);
  });

  it("the turnstile continues to win the new message", async () => {
    state.limitado = true;

    const r = await requestPasswordReset({ email: EMAIL });

    expect(r).toEqual({ ok: false, error: "rate_limited" });
  });

  it.each([
    ["devolve erro", { data: null, error: { message: "relation does not exist" } }],
    ["lança", "lanca"],
  ] as const)(
    "the bank that %s does NOT become 'without SMTP' — goes to GoTrue, as before",
    async (_, database) => {
      state.banco = database;
      state.resposta = failureDoGoTrue(500);

      const r = await requestPasswordReset({ email: EMAIL });

      expect(r).toEqual({ ok: false, error: "request_failed" });
      expect(state.chamouGoTrue).toBe(1);
    },
  );
});

describe("single-server without SMTP, WITH Resend (#3039)", () => {
  it("⭐ GoTrue is called and recovery follows: the kit takes Resend to it", async () => {
    state.resend = true;

    const r = await requestPasswordReset({ email: EMAIL });

    expect(r).toEqual({ ok: true });
    expect(state.chamouGoTrue).toBe(1);
  });

  it("GoTrue's fault here is the generic one, not 'without SMTP': the installation has somewhere to send", async () => {
    state.resend = true;
    state.resposta = failureDoGoTrue(500);

    const r = await requestPasswordReset({ email: EMAIL });

    expect(r).toEqual({ ok: false, error: "request_failed" });
    expect(state.chamouGoTrue).toBe(1);
  });
});

describe("Supabase off single-server (cloud or separate)", () => {
  it("without SMTP in the CRM, the behavior is as before: the login has its own email", async () => {
    vi.stubEnv("SINGLE_SERVER", "");
    state.resposta = { error: null };

    const r = await requestPasswordReset({ email: EMAIL });

    expect(r).toEqual({ ok: true });
    expect(state.chamouGoTrue).toBe(1);
  });
});

describe("single-server WITH SMTP", () => {
  it("⭐ CONTROL — the generic preserved: fails for another reason", async () => {
    state.banco = { data: ROW_WITH_SMTP, error: null };
    state.resposta = failureDoGoTrue(500);

    const r = await requestPasswordReset({ email: EMAIL });

    expect(r).toEqual({ ok: false, error: "request_failed" });
    expect(state.chamouGoTrue).toBe(1);
  });

  it("SMTP only in the CRM .env (without screen line) also counts", async () => {
    state.envSmtpHost = "smtp.revenda.com.br";
    state.envSmtpFrom = "nao-responda@revenda.com.br";

    const r = await requestPasswordReset({ email: EMAIL });

    expect(r).toEqual({ ok: true });
    expect(state.chamouGoTrue).toBe(1);
  });

  it("the path to success continues as it was", async () => {
    state.banco = { data: ROW_WITH_SMTP, error: null };

    const r = await requestPasswordReset({ email: EMAIL });

    expect(r).toEqual({ ok: true });
    expect(state.chamouGoTrue).toBe(1);
  });
});
