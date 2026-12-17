import { beforeEach, describe, expect, it, vi } from "vitest";

const queries: { platformAdmins: unknown; memberships: unknown } = {
  platformAdmins: { data: null, error: null },
  memberships: { data: [], error: null },
};

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => {} }),
}));
vi.mock("next/navigation", () => ({ redirect: () => { throw new Error("redirect"); } }));


const orgOfSupport: { data: unknown } = { data: { timezone: "Europe/Lisbon", currency: "EUR", country: "PT" } };
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => orgOfSupport };
      return chain;
    },
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async () => ({ data: null, error: null }),
    auth: {
      getUser: async () => ({
        data: { user: { id: "u1", email: "a@b.c", user_metadata: {} } },
        error: null,
      }),
    },
    from: (table: string) => {
      const target = table === "platform_admins" ? "platformAdmins" : "memberships";
      const result = () => queries[target as keyof typeof queries];
      const chain = {
        select: () => chain,
        eq: () => chain,
        is: () =>
          target === "platformAdmins"
            ? { maybeSingle: async () => result() }
            : { ...chain, then: chain.then },
        order: () => ({ ...chain, then: chain.then }),
        maybeSingle: async () => result(),
        then: (r: (v: unknown) => unknown) => Promise.resolve(result()).then(r),
      };
      return chain;
    },
  }),
}));

const { loadAuthUser, resolveActiveOrg: resolvesActiveOrg } = await import("@/lib/auth/server");


const { clearAll: forgetEverything } = await import("@/lib/auth/short-lived-cache");

beforeEach(() => {
  forgetEverything();
  queries.platformAdmins = { data: null, error: null };
  queries.memberships = { data: [], error: null };
});

describe("loadAuthUser — permission failure does not become 'no organization'", () => {
  it("memberships query that FAILS overflows, instead of returning zero orgs", async () => {
    queries.memberships = {
      data: null,
      error: { code: "PGRST002", message: "name resolution failed" },
    };
    await expect(loadAuthUser()).rejects.toThrow(/auth_permissions_unavailable/);
  });

  it("platform_admins query that FAILS overflows", async () => {
    queries.platformAdmins = {
      data: null,
      error: { code: "PGRST002", message: "name resolution failed" },
    };
    await expect(loadAuthUser()).rejects.toThrow(/auth_permissions_unavailable/);
  });

  it("the message says it was NOT an authorization decision", async () => {


    queries.memberships = { data: null, error: { code: "X", message: "boom" } };
    await expect(loadAuthUser()).rejects.toThrow(/was NOT downgraded by an authorization decision/);
  });

  it("user who REALLY has no organization continues to work, without error", async () => {


    queries.memberships = { data: [], error: null };
    const u = await loadAuthUser();
    expect(u?.organizations).toEqual([]);
  });

  it("user with organization resolves normally", async () => {
    queries.memberships = {
      data: [{ organization_id: "o1", role: "admin", organizations: { display_name: "Acme" } }],
      error: null,
    };
    const u = await loadAuthUser();
    expect(u?.organizations).toEqual([
      {
        organization_id: "o1",
        organization_name: "Acme",
        role: "admin",
        locale: null,
        timezone: null,


        currency: null,
        country: null,


        org_status: null,
        suspended_kind: null,
        interface_settings: { preset: "completa" },
        senha_provisoria: false,
      },
    ]);
  });

  it("brings status and type of suspension of the org and the scope of the platform admin", async () => {
    queries.platformAdmins = { data: { user_id: "u1", scope: "support_readonly", revoked_at: null }, error: null };
    queries.memberships = {
      data: [{ organization_id: "o1", role: "admin", organizations: { display_name: "Acme", status: "suspended", suspended_kind: "cobranca" } }],
      error: null,
    };
    const u = await loadAuthUser();
    expect(u?.is_platform_admin).toBe(true);
    expect(u?.platform_admin_scope).toBe("support_readonly");
    expect(u?.organizations[0]).toMatchObject({ org_status: "suspended", suspended_kind: "cobranca" });
  });

  it("the ACIVA organization takes the currency and country to the customer", async () => {
    queries.memberships = {
      data: [
        {
          organization_id: "o1",
          role: "admin",
          organizations: {
            display_name: "Stolia",
            locale: "pt-BR",
            timezone: "Europe/Lisbon",
            currency: "EUR",
            country: "PT",
            status: "active",
          },
        },
      ],
      error: null,
    };
    const u = await loadAuthUser();
    const active = await resolvesActiveOrg(u!);
    expect(active).toMatchObject({ orgId: "o1", currency: "EUR", country: "PT" });
  });

  it("in administrative monitoring the organization also arrives complete", async () => {
    const active = await resolvesActiveOrg({
      id: "u1",
      support: { status: "active", organization_id: "o9", name: "Stolia", access_mode: "full" },
    } as never);
    expect(active).toMatchObject({
      orgId: "o9",
      role: "admin",
      timezone: "Europe/Lisbon",
      currency: "EUR",
      country: "PT",
    });
  });
});
