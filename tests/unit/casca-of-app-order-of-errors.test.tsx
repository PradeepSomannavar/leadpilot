import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({
  redirect: (d: string) => { throw new Error(`REDIRECT:${d}`); },
}));
vi.mock("@/lib/channels/health", () => ({ listDisconnectedConnections: vi.fn(async () => []) }));
vi.mock("@/lib/installation/modules", () => ({ enabledModules: async () => [] }));
vi.mock("@/lib/auth/revoked-membership", () => ({ wasAccessRevoked: async () => false }));
vi.mock("@/lib/branding/installation", () => ({ installationBranding: async () => ({}) }));
vi.mock("@/lib/branding/organization", () => ({
  resolveOrganizationBranding: () => ({ name: "x", logoUrl: null, cor: "#000000",
    origens: { nome: "instalacao", logoUrl: "instalacao", cor: "instalacao" } }),
}));

const U = "11111111-1111-4111-8111-111111111111";
const O = "22222222-2222-4222-8222-222222222222";

function customer(orders: string[], rows: Record<string, { data: unknown; error: unknown }>, explode: string[] = []) {
  return {
    from(t: string) {
      orders.push(t);
      if (explode.includes(t)) throw new Error(`explodiu ${t}`);
      const r = async () => rows[t] ?? { data: null, error: null };
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "is", "order", "limit", "in"]) q[m] = () => q;
      q.maybeSingle = r;
      q.then = (ok: (v: unknown) => unknown, f: (e: unknown) => unknown) => r().then(ok, f);
      return q;
    },
  };
}

const rejections: unknown[] = [];
const notesRejection = (e: unknown) => { rejections.push(e); };
process.on("unhandledRejection", notesRejection);
afterAll(() => { process.off("unhandledRejection", notesRejection); });
beforeEach(() => { vi.resetModules(); vi.clearAllMocks(); rejections.length = 0; });

describe("/app shell: parallel reads do not change the order of errors or leave an orphan promise", () => {
  it("loadAuthUser: permission AND support error together -> permission expires", async () => {
    const orders: string[] = [];
    vi.mocked(createClient).mockResolvedValue({
      ...customer(orders, { user_organizations: { data: null, error: { code: "X", message: "boom" } } }),
      rpc: async () => ({ data: null, error: { message: "rpc caiu" } }),
      auth: { getUser: async () => ({ data: { user: { id: U, user_metadata: {} } }, error: null }) },
    } as never);
    const { loadAuthUser } = await import("@/lib/auth/server");
    await expect(loadAuthUser()).rejects.toThrow(/auth_permissions_unavailable/);
    await new Promise((r) => setTimeout(r, 10));
    expect(rejections).toEqual([]);
  });

  it("loadAuthUser: only support fails -> throws support message", async () => {
    vi.mocked(createClient).mockResolvedValue({
      ...customer([], { user_organizations: { data: [], error: null } }),
      rpc: async () => ({ data: null, error: { message: "rpc caiu" } }),
      auth: { getUser: async () => ({ data: { user: { id: U, user_metadata: {} } }, error: null }) },
    } as never);
    const { loadAuthUser } = await import("@/lib/auth/server");
    await expect(loadAuthUser()).rejects.toThrow(/administrative support session/i);
  });

  it("loadAuthUser: no session -> null and no reading or RPC", async () => {
    const orders: string[] = [];
    const rpc = vi.fn();
    vi.mocked(createClient).mockResolvedValue({
      ...customer(orders, {}), rpc,
      auth: { getUser: async () => ({ data: { user: null }, error: { name: "AuthSessionMissingError" } }) },
    } as never);
    const { loadAuthUser } = await import("@/lib/auth/server");
    await expect(loadAuthUser()).resolves.toBeNull();
    expect(orders).toEqual([]);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("Mfa requirement: non-admin without org does not read anything; admin with org read both", async () => {
    const p1: string[] = [];
    vi.mocked(createAdminClient).mockReturnValue(customer(p1, {}) as never);
    const { mfaRequirement: exigenciaOfMfa } = await import("@/lib/auth/server");
    await exigenciaOfMfa("agent", false, U, undefined);
    expect(p1).toEqual([]);
    const p2: string[] = [];
    vi.mocked(createAdminClient).mockReturnValue(customer(p2, {
      platform_admins: { data: { mfa_required: true }, error: null },
    }) as never);
    const r = await exigenciaOfMfa("agent", true, U, O);
    expect(p2.sort()).toEqual(["organizations", "platform_admins"]);
    expect(r.bloqueia).toBe(true);
  });

  for (const modo of ["explode", "erro"] as const) {
    it(`AppLayout: org suspended redirects even with theme ${modo}; no orphan rejection`, async () => {
      const orders: string[] = [];
      vi.mocked(createAdminClient).mockReturnValue(customer(orders, {
        organizations: { data: { onboarded_at: "2026-01-01", status: "suspended", settings: null }, error: null },
        organization_extensions: { data: null, error: { message: "sem tabela" } },
      }, modo === "explode" ? ["organization_extensions"] : []) as never);
      vi.doMock("@/lib/auth/server", () => ({
        loadAuthUser: async () => ({ id: U, idioma: "pt-BR", is_platform_admin: false, support: null, organizations: [] }),
        resolveActiveOrg: async () => ({ orgId: O, role: "admin", interface_settings: null }),
        isMfaEnrolled: async () => true,
        requireMfaProof: async () => {},
        requiresMfa: async () => false,
      }));
      const { default: AppLayout } = await import("@/app/app/layout");
      await expect(AppLayout({ children: null }) as Promise<unknown>).rejects.toThrow("REDIRECT:/account-suspended");
      await new Promise((r) => setTimeout(r, 10));
      expect(rejections).toEqual([]);
      vi.doUnmock("@/lib/auth/server");
    });
  }
});
