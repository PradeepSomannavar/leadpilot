import { beforeEach, describe, expect, it, vi } from "vitest";


const m = vi.hoisted(() => ({
  audit: vi.fn(),
  redirect: vi.fn(),
  createClient: vi.fn(),
  getUser: vi.fn(),
  updateUser: vi.fn(),
  getAal: vi.fn(),
  signOut: vi.fn(async () => ({ error: null })),
  /** Flagged memberships visible to the session (#3876). */
  marcados: [] as Array<{ organization_id: string }>,
  adminUpdate: vi.fn(),
  adminIn: vi.fn(),
  adminEq: vi.fn(),
  adminErro: null as null | { code: string },
  invalidar: vi.fn(),
  logErro: vi.fn(),
}));

/** PostgREST chain that resolves to the given result when awaited. */
function chain(result: () => unknown, espioes: Record<string, (...a: unknown[]) => void> = {}) {
  const c: Record<string, unknown> = {
    then: (ok: (v: unknown) => void) => ok(result()),
  };
  for (const metodo of ["select", "update", "in", "eq"]) {
    c[metodo] = (...args: unknown[]) => {
      espioes[metodo]?.(...args);
      return c;
    };
  }
  return c;
}

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-request-id": "req-4313" }),
}));
vi.mock("next/navigation", () => ({ redirect: m.redirect }));
vi.mock("@/lib/audit", () => ({ audit: m.audit }));
vi.mock("@/lib/auth/rate-limit", () => ({
  isMfaLockedByFailures: async () => false,
  recordMfaFailure: async () => undefined,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    m.createClient();
    return {
      auth: {
        getUser: m.getUser,
        updateUser: m.updateUser,
        mfa: { getAuthenticatorAssuranceLevel: m.getAal },
        signOut: m.signOut,
      },
      from: () => chain(() => ({ data: m.marcados, error: null })),
    };
  },
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () =>
      chain(() => ({ data: null, error: m.adminErro }), {
        update: m.adminUpdate,
        in: m.adminIn,
        eq: m.adminEq,
      }),
  }),
}));
vi.mock("@/lib/auth/short-lived-cache", () => ({ invalidateUser: m.invalidar }));
// Ordinary recovery, not a support session: `permanentAccessError` lets it through.
vi.mock("@/lib/auth/server", () => ({ loadAuthUser: async () => ({ support: null }) }));
vi.mock("@/lib/logger", () => ({ logger: { error: m.logErro, warn: vi.fn(), info: vi.fn() } }));

const { updatePassword } = await import("./updatePassword");

/** Same sentence as the schema message — the dictionary key (pt → es). */
const MESSAGE = "Password too long: the limit is 72 bytes";

/** Exactly 72 bytes: 4 + 68 ASCII characters, one byte each. */
const PASSWORD_72_BYTES = `Aa1!${"b".repeat(68)}`;
/** 73 bytes: one ASCII character above the bcrypt limit. */
const PASSWORD_73_BYTES = `${PASSWORD_72_BYTES}b`;

beforeEach(() => {
  vi.clearAllMocks();
  m.getUser.mockResolvedValue({ data: { user: { id: "u-ana" } }, error: null });
  m.getAal.mockResolvedValue({ data: { currentLevel: "aal1", nextLevel: "aal1" } });
  m.updateUser.mockResolvedValue({ data: { user: { id: "u-ana" } }, error: null });
  m.marcados = [];
  m.adminErro = null;
});

describe("updatePassword — recovery clears the temporary password flag (#3876)", () => {
  const PASSWORD = "Nova-senha-1";

  it("clears the flag on the server only for the user's own memberships", async () => {
    m.marcados = [{ organization_id: "org-a" }];
    await updatePassword({ password: PASSWORD, password_confirm: PASSWORD });

    expect(m.adminUpdate).toHaveBeenCalledWith({ senha_provisoria: false });
    expect(m.adminIn).toHaveBeenCalledWith("organization_id", ["org-a"]);
    expect(m.adminEq).toHaveBeenCalledWith("user_id", "u-ana");
    expect(m.invalidar).toHaveBeenCalledWith("u-ana");
    expect(m.redirect).toHaveBeenCalledWith("/login?reset=success");
  });

  it("without the flag, writes nothing", async () => {
    await updatePassword({ password: PASSWORD, password_confirm: PASSWORD });
    expect(m.adminUpdate).not.toHaveBeenCalled();
    expect(m.redirect).toHaveBeenCalledWith("/login?reset=success");
  });

  it("logs a clearing failure without undoing recovery", async () => {
    m.marcados = [{ organization_id: "org-a" }];
    m.adminErro = { code: "XX000" };
    await updatePassword({ password: PASSWORD, password_confirm: PASSWORD });
    expect(m.logErro).toHaveBeenCalled();
    expect(m.invalidar).not.toHaveBeenCalled();
    expect(m.redirect).toHaveBeenCalledWith("/login?reset=success");
  });

  it("a password rejected by GoTrue does not change the flag", async () => {
    m.marcados = [{ organization_id: "org-a" }];
    m.updateUser.mockResolvedValueOnce({ data: null, error: { message: "boom" } });
    await updatePassword({ password: PASSWORD, password_confirm: PASSWORD });
    expect(m.adminUpdate).not.toHaveBeenCalled();
  });
});

describe("updatePassword — 72-byte limit (issue #4313)", () => {
  it("rejects 73 bytes in the schema with the new message and without calling GoTrue", async () => {
    expect(Buffer.byteLength(PASSWORD_73_BYTES, "utf8")).toBe(73);

    const res = await updatePassword({
      password: PASSWORD_73_BYTES,
      password_confirm: PASSWORD_73_BYTES,
    });

    expect(res).toMatchObject({ ok: false, error: "validation_error" });
    expect(res.details?.password).toContain(MESSAGE);
    expect(m.createClient).not.toHaveBeenCalled();
    expect(m.updateUser).not.toHaveBeenCalled();
  });

  it("maps GoTrue's password length error to password_too_long", async () => {
    m.updateUser.mockResolvedValue({
      data: { user: null },
      error: {
        message: "Password cannot be longer than 72 characters",
        code: "validation_failed",
        status: 400,
      },
    });

    // 72 bytes pass schema validation and reach the provider: GoTrue can
    // still reject them if the schema and server version disagree.
    const res = await updatePassword({
      password: PASSWORD_72_BYTES,
      password_confirm: PASSWORD_72_BYTES,
    });

    expect(res).toEqual({ ok: false, error: "password_too_long" });
    expect(m.updateUser).toHaveBeenCalledWith({ password: PASSWORD_72_BYTES });
  });

  it("same_password remains unchanged", async () => {
    m.updateUser.mockResolvedValue({
      data: { user: null },
      error: {
        message: "New password should be different from the old password.",
        code: "same_password",
        status: 422,
      },
    });

    const res = await updatePassword({
      password: PASSWORD_72_BYTES,
      password_confirm: PASSWORD_72_BYTES,
    });

    expect(res).toEqual({ ok: false, error: "same_password" });
  });
});
