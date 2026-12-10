import { beforeEach, describe, expect, it, vi } from "vitest";

/** Event written by the action — explicit type so `mock.calls` does not become an empty tuple. */
type AuditEvent = {
  action: string;
  actorUserId?: string;
  organizationId?: string;
  metadata?: Record<string, unknown>;
};

const h = vi.hoisted(() => ({
  loadAuthUser: vi.fn(),
  updateUser: vi.fn(),
  audit: vi.fn(async (_e: AuditEvent) => undefined),
  invalidar: vi.fn(),
  adminUpdate: vi.fn(),
  limpaErro: null as null | { message: string; code?: string },
  redirect: vi.fn(),
  log: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => ({ get: () => null })),
}));
vi.mock("next/navigation", () => ({ redirect: h.redirect }));
vi.mock("@/lib/http/ip-do-cliente", () => ({ clientIpFromHeaders: () => null }));
vi.mock("@/lib/auth/server", () => ({ loadAuthUser: h.loadAuthUser }));
vi.mock("@/lib/auth/short-lived-cache", () => ({ invalidateUser: h.invalidar }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/logger", () => ({ logger: { error: h.log, warn: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ auth: { updateUser: h.updateUser } })),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      update: (payload: Record<string, unknown>) => {
        h.adminUpdate(payload);
        // Chainable PostgREST builder: `.in`/`.eq` in either order resolve to the
        // same result, and the action's `await` calls `then`.
        const step = {
          in: () => step,
          eq: () => step,
          then: (resolve: (v: { error: unknown }) => unknown) =>
            Promise.resolve({ error: h.limpaErro }).then(resolve),
        };
        return step;
      },
    }),
  }),
}));

import { changeTemporaryPassword } from "./changeTemporaryPassword";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG = "22222222-2222-4222-8222-222222222222";
const NEW_PASSWORD = "MinhaSenha#2026";

function userWith(temporaryPassword: boolean | undefined, extra: Record<string, unknown> = {}) {
  return {
    id: USER_ID,
    email: "pessoa@empresa.test",
    full_name: "Person",
    avatar_url: null,
    is_platform_admin: false,
    idioma: "pt-BR",
    organizations: [
      {
        organization_id: ORG,
        organization_name: "Business",
        role: "agent",
        org_status: "active",
        senha_provisoria: temporaryPassword,
      },
    ],
    ...extra,
  };
}

const entrada = { password: NEW_PASSWORD, password_confirm: NEW_PASSWORD };

beforeEach(() => {
  vi.clearAllMocks();
  h.limpaErro = null;
  h.updateUser.mockResolvedValue({ data: { user: { id: USER_ID } }, error: null });
  h.loadAuthUser.mockResolvedValue(userWith(true));
});

describe("trocarSenhaProvisoria — first-access guard", () => {
  it("changes the password, removes the flag, invalidates the snapshot, and redirects to /app", async () => {
    const res = await changeTemporaryPassword(entrada);

    expect(res).toBeUndefined(); // redirect ends the flow
    expect(h.updateUser).toHaveBeenCalledWith({ password: NEW_PASSWORD });
    expect(h.adminUpdate).toHaveBeenCalledWith({ senha_provisoria: false });
    expect(h.invalidar).toHaveBeenCalledWith(USER_ID);
    expect(h.redirect).toHaveBeenCalledWith("/app");

    const event = h.audit.mock.calls[0]![0];
    expect(event.action).toBe("auth.password_change_completed");
    expect(event.actorUserId).toBe(USER_ID);
    expect(event.metadata).toEqual({ organizacoes: [ORG] });
    // NEVER put the password in the audit trail.
    expect(JSON.stringify(event.metadata)).not.toContain(NEW_PASSWORD);
    expect(JSON.stringify(h.log.mock.calls)).not.toContain(NEW_PASSWORD);
  });

  it("an invited user without the flag is unaffected: no change and no audit", async () => {
    h.loadAuthUser.mockResolvedValue(userWith(undefined));
    const res = await changeTemporaryPassword(entrada);
    expect(res).toMatchObject({ ok: false, error: "not_required" });
    expect(h.updateUser).not.toHaveBeenCalled();
    expect(h.invalidar).not.toHaveBeenCalled();
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("returns session_expired without a session", async () => {
    h.loadAuthUser.mockResolvedValue(null);
    const res = await changeTemporaryPassword(entrada);
    expect(res).toMatchObject({ ok: false, error: "session_expired" });
    expect(h.updateUser).not.toHaveBeenCalled();
  });

  it("rejects a weak password under the recovery rules before calling GoTrue", async () => {
    const res = await changeTemporaryPassword({ password: "senhafraca", password_confirm: "senhafraca" });
    expect(res).toMatchObject({ ok: false, error: "validation_error" });
    expect(h.updateUser).not.toHaveBeenCalled();
  });

  it("rejects passwords that do not match", async () => {
    const res = await changeTemporaryPassword({ password: NEW_PASSWORD, password_confirm: `${NEW_PASSWORD}1` });
    expect(res).toMatchObject({ ok: false, error: "validation_error" });
    expect(h.updateUser).not.toHaveBeenCalled();
  });

  it("reusing the current password returns same_password and does NOT clear the flag", async () => {
    h.updateUser.mockResolvedValue({
      data: { user: null },
      error: { message: "New password should be different from the old password." },
    });
    const res = await changeTemporaryPassword(entrada);
    expect(res).toMatchObject({ ok: false, error: "same_password" });
    expect(h.adminUpdate).not.toHaveBeenCalled();
    expect(h.invalidar).not.toHaveBeenCalled();
  });

  it("audits a GoTrue failure as auth.password_change_failed without leaking the raw error", async () => {
    h.updateUser.mockResolvedValue({
      data: { user: null },
      error: { message: `weird failure for ${NEW_PASSWORD}`, code: "unexpected_failure" },
    });
    const res = await changeTemporaryPassword(entrada);
    expect(res).toMatchObject({ ok: false, error: "update_failed" });
    const event = h.audit.mock.calls[0]![0];
    expect(event.action).toBe("auth.password_change_failed");
    expect(JSON.stringify(event.metadata)).not.toContain(NEW_PASSWORD);
  });

  it("reports a failure to clear the flag rather than pretending success", async () => {
    h.limpaErro = { message: "boom", code: "XX000" };
    const res = await changeTemporaryPassword(entrada);
    expect(res).toMatchObject({ ok: false, error: "update_failed" });
    expect(h.redirect).not.toHaveBeenCalled();
    expect(h.invalidar).not.toHaveBeenCalled();
    expect(h.log).toHaveBeenCalled();
  });

  it("a support session is never required to change its password", async () => {
    h.loadAuthUser.mockResolvedValue(
      userWith(true, { support: { status: "active", organization_id: ORG, name: "Business", access_mode: "full" } }),
    );
    const res = await changeTemporaryPassword(entrada);
    expect(res).toMatchObject({ ok: false, error: "not_required" });
    expect(h.updateUser).not.toHaveBeenCalled();
  });
});
