import { beforeEach, describe, expect, it, vi } from "vitest";

const state = { verificacoes: 0 };

vi.mock("server-only", () => ({}));

vi.mock("next/headers", () => ({
  // Empty jar on every request: the client does not send the cookie back.
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => ({
    get: (k: string) => (k === "x-forwarded-for" ? "198.51.100.7" : null),
  }),
}));

vi.mock("next/navigation", () => ({
  redirect: () => {
    throw new Error("redirect");
  },
}));

vi.mock("@/lib/audit", () => ({ audit: async () => {} }));
vi.mock("@/lib/auth/dispositivo-confiavel", () => ({
  confiarNesteDispositivo: async () => {},
  DIAS_DE_CONFIANCA: 30,
}));

let user = "";

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: user } }, error: null }),
      updateUser: async () => ({ error: null }),
      signOut: async () => ({ error: null }),
      mfa: {
        getAuthenticatorAssuranceLevel: async () => ({
          data: { currentLevel: "aal1", nextLevel: "aal2" },
        }),
        listFactors: async () => ({
          data: { totp: [{ id: "fator-1", status: "verified" }] },
        }),
        challenge: async () => ({ data: { id: "desafio-1" }, error: null }),
        verify: async () => {
          state.verificacoes += 1;
          return { error: { message: "Invalid TOTP code entered" } };
        },
      },
    },
  }),
}));

const PASSWORD = { password: "Nova-senha-1", password_confirm: "Nova-senha-1", mfa_code: "000000" };

describe("second-factor failure limit", () => {
  beforeEach(() => {
    vi.resetModules();
    state.verificacoes = 0;
    user = crypto.randomUUID();
  });

  it("verifyMfa blocks the fourth attempt before checking the code", async () => {
    const { verifyMfa } = await import("./verifyMfa");
    const responses = [];
    for (let i = 0; i < 4; i++) responses.push((await verifyMfa("000000")).error);

    expect(responses).toEqual(["mfa_invalid", "mfa_invalid", "mfa_invalid", "mfa_locked"]);
    expect(state.verificacoes).toBe(3);
  });

  it("updatePassword blocks the fourth attempt before checking the code", async () => {
    const { updatePassword } = await import("./updatePassword");
    const responses = [];
    for (let i = 0; i < 4; i++) responses.push((await updatePassword(PASSWORD)).error);

    expect(responses).toEqual(["mfa_invalid", "mfa_invalid", "mfa_invalid", "mfa_locked"]);
    expect(state.verificacoes).toBe(3);
  });

  it("both screens share the same per-user bucket", async () => {
    const { verifyMfa } = await import("./verifyMfa");
    const { updatePassword } = await import("./updatePassword");
    for (let i = 0; i < 3; i++) await verifyMfa("000000");

    expect((await updatePassword(PASSWORD)).error).toBe("mfa_locked");
    expect(state.verificacoes).toBe(3);
  });
});
