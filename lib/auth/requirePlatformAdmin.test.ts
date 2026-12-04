import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ linha: null as Record<string, unknown> | null, divida: false }));
vi.mock("next/navigation", () => ({
  redirect: (destination: string) => {
    throw new Error(`redirect:${destination}`);
  },
}));
vi.mock("@/lib/auth/server", () => ({ mfaEmDividaEstrita: async () => h.divida }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: "pa-1" } } }),
      mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: "aal2" } }) },
    },
    from: () => {
      const c: Record<string, unknown> = {};
      c.select = () => c;
      c.eq = () => c;
      c.is = () => c;
      c.maybeSingle = async () => ({ data: h.linha, error: null });
      return c;
    },
  }),
}));

import {
  EscritaDePlatformAdminNegada,
  falhaDaEscritaDePlatformAdmin,
  requirePlatformAdminEscrita,
} from "./requirePlatformAdmin";
import { escreveComoPlatformAdmin } from "./types";
import { escritaDeAdminOuRecusa } from "./escritaDeAdminOuRecusa";
import { MENSAGEM_DA_RECUSA_DE_ESCRITA, ehRecusaDeEscrita } from "./recusa-de-escrita-de-admin";

const row = (scope: string) => ({ user_id: "pa-1", scope, mfa_required: false, revoked_at: null });
async function refusal(): Promise<unknown> {
  return requirePlatformAdminEscrita().then(() => null, (e: unknown) => e);
}

beforeEach(() => {
  h.linha = null;
  h.divida = false;
});

describe("requirePlatformAdminEscrita", () => {
  it("full with current session passes and returns context", async () => {
    h.linha = row("full");
    await expect(requirePlatformAdminEscrita()).resolves.toMatchObject({ platformAdmin: { scope: "full" } });
  });
  it("support_readonly is rejected with forbidden_scope", async () => {
    h.linha = row("support_readonly");
    const e = await refusal();
    expect(e).toBeInstanceOf(EscritaDePlatformAdminNegada);
    expect(e).toMatchObject({ code: "forbidden_scope" });
  });
  it("full with overdue MFA is rejected with mfa_required", async () => {
    h.linha = row("full");
    h.divida = true;
    expect(await refusal()).toMatchObject({ code: "mfa_required" });
  });
  it("non-platform-admin users remain redirected as in requirePlatformAdmin", async () => {
    expect(String(await refusal())).toContain("redirect:/admin/forbidden");
  });
  it("falhaDaEscritaDePlatformAdmin: named refusals use their code, others use forbidden", async () => {
    const a = falhaDaEscritaDePlatformAdmin(new EscritaDePlatformAdminNegada("forbidden_scope", "x"), "r1");
    expect(a.status).toBe(403);
    expect((await a.json()).error.code).toBe("forbidden_scope");
    const b = falhaDaEscritaDePlatformAdmin(new Error("redirect:/admin/forbidden"), "r2", "Só o dono.");
    expect(await b.json()).toMatchObject({ error: { code: "forbidden", message: "Só o dono." } });
  });
});

describe("escritaDeAdminOuRecusa — server-action refusal is a RESULT, not a throw", () => {
  it("full and current → ok with context", async () => {
    h.linha = row("full");
    await expect(escritaDeAdminOuRecusa()).resolves.toMatchObject({ ok: true, ctx: { platformAdmin: { scope: "full" } } });
  });
  it("support_readonly → {ok:false, error:'forbidden_scope'} (screen reads reason, not error boundary)", async () => {
    h.linha = row("support_readonly");
    await expect(escritaDeAdminOuRecusa()).resolves.toEqual({ ok: false, error: "forbidden_scope" });
  });
  it("overdue MFA → {ok:false, error:'mfa_required'}", async () => {
    h.linha = row("full");
    h.divida = true;
    await expect(escritaDeAdminOuRecusa()).resolves.toEqual({ ok: false, error: "mfa_required" });
  });
  it("non-platform-admin users remain REDIRECTED: redirect throws are not swallowed", async () => {
    await expect(escritaDeAdminOuRecusa()).rejects.toThrow("redirect:/admin/forbidden");
  });
  it("the screen phrase matches the server throw and belongs only to those two codes", async () => {
    h.linha = row("support_readonly");
    expect(await refusal()).toMatchObject({ message: MENSAGEM_DA_RECUSA_DE_ESCRITA.forbidden_scope });
    expect(ehRecusaDeEscrita("mfa_required")).toBe(true);
    expect(ehRecusaDeEscrita("write_failed")).toBe(false);
    expect(ehRecusaDeEscrita(undefined)).toBe(false);
  });
});

describe("escreveComoPlatformAdmin — role shortcut requires full scope", () => {
  it.each([
    [{ is_platform_admin: true, platform_admin_scope: "full" }, true],
    [{ is_platform_admin: true, platform_admin_scope: "support_readonly" }, false],
    [{ is_platform_admin: true, platform_admin_scope: null }, false],
    [{ is_platform_admin: true }, false],
    [{ is_platform_admin: false, platform_admin_scope: "full" }, false],
  ])("%o → %s (absent = no write)", (user, expected) => {
    expect(escreveComoPlatformAdmin(user)).toBe(expected);
  });
});
