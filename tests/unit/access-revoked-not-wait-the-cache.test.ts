import { readFileSync } from "node:fs";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";

const clock = { agora: Date.UTC(2026, 9, 29, 12, 0, 0) };
const EXPIRACAO_DO_TOKEN_S = Math.floor(clock.agora / 1000) + 3600;


let cookieStore: { name: string; value: string }[] = [];

const state = {
  membros: [] as { organization_id: string; role: string; organizations: unknown }[],
  erroDeVinculo: null as null | { code: string; message: string },
  platformAdmin: null as null | { user_id: string; scope: string },
  papel: null as string | null,
  leiturasDeVinculo: 0,
  getUsers: 0,
  suporte: null as unknown,
  leiturasDeSuporte: 0,
};

function cookieOfSession(): { name: string; value: string } {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const token = `${b64({ alg: "HS256" })}.${b64({ sub: USER_ID, exp: EXPIRACAO_DO_TOKEN_S })}.assinatura`;
  return {
    name: "sb-deskcomm-auth",
    value: `base64-${b64({ access_token: token, expires_at: EXPIRACAO_DO_TOKEN_S })}`,
  };
}

function chain(result: () => unknown) {
  const elo = {
    select: () => elo,
    eq: () => elo,
    is: () => elo,
    order: () => elo,
    not: () => elo,
    maybeSingle: async () => result(),
    then: (resolves: (v: unknown) => unknown) => Promise.resolve(result()).then(resolves),
  };
  return elo;
}

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => cookieStore.find((c) => c.name === name),
    getAll: () => cookieStore,
    set: () => {},
    delete: () => {},
  }),
  headers: async () => ({ get: () => null }),
}));

vi.mock("next/navigation", () => ({
  redirect: () => {
    throw new Error("redirect");
  },
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => chain(() => ({ data: null, error: null })),
    rpc: async () => ({ data: null, error: null }),
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => {
        state.getUsers += 1;
        return {
          data: { user: { id: USER_ID, email: "membro@example.com", user_metadata: {} } },
          error: null,
        };
      },
      mfa: {
        getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: "aal2" } }),
      },
    },
    from: (table: string) => {
      if (table === "user_organizations") {
        state.leiturasDeVinculo += 1;
        return chain(() => ({ data: state.membros, error: state.erroDeVinculo }));
      }
      if (table === "platform_admins") {
        return chain(() => ({ data: state.platformAdmin, error: null }));
      }
      return chain(() => ({ data: null, error: null }));
    },
    rpc: async (fn: string) => {
      if (fn === "fn_user_role_in_org") return { data: state.papel, error: null };


      if (fn === "fn_support_context") {
        state.leiturasDeSuporte += 1;
        return { data: state.suporte, error: null };
      }
      return { data: true, error: null };
    },
  }),
}));

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const { clearAll: forgetEverything, invalidateUser: invalidarUser } = await import("@/lib/auth/short-lived-cache");
const { loadAuthUser } = await import("@/lib/auth/server");
const { requireRole } = await import("@/lib/auth/require-role");

beforeEach(() => {
  forgetEverything();
  clock.agora = Date.UTC(2026, 9, 29, 12, 0, 0);
  vi.spyOn(Date, "now").mockImplementation(() => clock.agora);
  cookieStore = [cookieOfSession()];
  state.membros = [
    { organization_id: ORG_ID, role: "admin", organizations: { display_name: "Acme", status: "active" } },
  ];
  state.erroDeVinculo = null;
  state.platformAdmin = null;
  state.papel = "admin";
  state.leiturasDeVinculo = 0;
  state.getUsers = 0;
  state.suporte = null;
  state.leiturasDeSuporte = 0;
});

afterEach(() => {
  vi.restoreAllMocks();
  forgetEverything();
});

describe("short cache between requests (#3696)", () => {
  it("two requests in the window read the link ONCE", async () => {
    await loadAuthUser();
    await loadAuthUser();
    expect(state.leiturasDeVinculo).toBe(1);
  });

  it("After the 30 s TTL, read again — the cache wins on its own", async () => {
    await loadAuthUser();
    clock.agora += 31_000;
    await loadAuthUser();
    expect(state.leiturasDeVinculo).toBe(2);
  });

  it("the session cache also saves the `/auth/v1/user` of the second request", async () => {
    await loadAuthUser();
    await loadAuthUser();
    expect(state.getUsers).toBe(1);
  });

  it("without a recognizable session cookie, `getUser` is not reused", async () => {
    cookieStore = [{ name: "active_org", value: ORG_ID }];
    await loadAuthUser();
    await loadAuthUser();
    expect(state.getUsers).toBe(2);
    expect(state.leiturasDeVinculo).toBe(1);
  });

  it("database error is NOT cached: it overflows now and the next request tries again", async () => {
    state.erroDeVinculo = { code: "PGRST002", message: "name resolution failed" };
    await expect(loadAuthUser()).rejects.toThrow(/auth_permissions_unavailable/);

    state.erroDeVinculo = null;
    const after = await loadAuthUser();
    expect(after?.organizations).toHaveLength(1);
    expect(state.leiturasDeVinculo).toBe(2);
  });
});

describe("REVOCATION — the next request must DENY", () => {
  it("revoking the link + invalidating drops access immediately (not in 30 seconds)", async () => {

    const before = await requireRole("admin");
    expect(before.ok).toBe(true);



    state.membros = [];
    state.papel = null;
    invalidarUser(USER_ID);


    const after = await requireRole("admin");
    expect(after.ok).toBe(false);
    if (after.ok) throw new Error("unreachable");
    expect(after.response.status).toBe(403);
    const body = await after.response.json();
    expect(body.error.code).toBe("forbidden_tenant");
  });

  it("changing the role is also worth it instantly — promotion and demotion", async () => {
    expect((await requireRole("admin")).ok).toBe(true);

    state.papel = "agent";
    invalidarUser(USER_ID);

    const rebaixado = await requireRole("admin");
    expect(rebaixado.ok).toBe(false);
    if (rebaixado.ok) throw new Error("unreachable");
    expect((await rebaixado.response.json()).error.code).toBe("forbidden_role");
  });

  it("the declared price: WITHOUT invalidation, the TTL window authorizes", async () => {
    expect((await requireRole("admin")).ok).toBe(true);
    state.membros = [];


    expect((await requireRole("admin")).ok).toBe(true);


    invalidarUser(USER_ID);
    expect((await requireRole("admin")).ok).toBe(false);


    forgetEverything();
    expect((await requireRole("admin")).ok).toBe(false);
  });
});

describe("identity reaches OTHER sessions and active tracking is not saved", () => {
  it("invalidateUser drops getUser in the cache of a session whose cookie the request does not have", async () => {
    const otherSession = { ...cookieOfSession(), value: `${cookieOfSession().value}x` };
    cookieStore = [otherSession];
    await loadAuthUser();
    await loadAuthUser();
    expect(state.getUsers).toBe(1);


    cookieStore = [cookieOfSession()];
    invalidarUser(USER_ID);

    cookieStore = [otherSession];
    await loadAuthUser();
    expect(state.getUsers).toBe(2);
  });

  it("ACTIVE monitoring is reread with each request (expires by the clock, without invalidation)", async () => {
    state.suporte = {
      id: "33333333-3333-4333-8333-333333333333",
      organization_id: ORG_ID,
      actor_user_id: USER_ID,
      auth_session_id: "44444444-4444-4444-8444-444444444444",
      previous_organization_id: null,
      expires_at: new Date(clock.agora + 60_000).toISOString(),
      name: "Acme",
      locale: null,
      access_mode: "full",
      status: "active",
    };
    expect((await loadAuthUser())?.support?.status).toBe("active");
    state.suporte = { ...(state.suporte as object), status: "expired" };
    expect((await loadAuthUser())?.support?.status).toBe("expired");
    expect(state.leiturasDeSuporte).toBe(2);
  });

  it("control: the ABSENCE of monitoring remains in the cache", async () => {
    await loadAuthUser();
    await loadAuthUser();
    expect(state.leiturasDeSuporte).toBe(1);
  });
});

describe("CERCA — whoever writes a bond, role or state of organization invalidates", () => {
  const ROOT = path.resolve(__dirname, "../..");


  const WRITES_OF_AUTHORIZATION = [
    "app/api/v1/team/[user_id]/revoke/route.ts",
    "app/api/v1/team/[user_id]/reactivate/route.ts",
    "app/api/v1/team/[user_id]/_shared.ts",
    "app/api/v1/team/[user_id]/interface/route.ts",
    "app/api/v1/admin/tenants/[id]/suspend/route.ts",
    "app/api/v1/admin/tenants/[id]/reactivate/route.ts",
    "app/api/v1/admin/tenants/[id]/impersonate/route.ts",
    "app/api/v1/admin/impersonate/end/route.ts",
    "app/actions/auth/signOut.ts",
    "app/actions/settings/signOutEverywhere.ts",
    "lib/auth/apply-invitation.ts",
    "lib/auth/provision.ts",

    "lib/tenants/registration-data.ts",
    "app/actions/onboarding/_shared.ts",

    "app/actions/settings/switchLanguage.ts",
    "app/actions/settings/updateProfile.ts",
    "app/api/v1/admin/tenants/[id]/members/[userId]/email/route.ts",


    "app/actions/auth/signInWithPassword.ts",
    "app/auth/callback/route.ts",
    "app/auth/confirm/route.ts",
  ];

  it.each(WRITES_OF_AUTHORIZATION)("%s invalidates short cache", (relativo) => {
    const source = readFileSync(path.join(ROOT, relativo), "utf8");
    expect(source).toMatch(/@\/lib\/auth\/short-lived-cache/);
    expect(source).toMatch(/invalidate(User|Organization|Session)\(/);
  });

  it("no other file writes to user_organizations without invalidating", async () => {
    const { readdirSync, statSync } = await import("node:fs");
    const problematicos: string[] = [];

    const WRITE = /^\.(update|insert|upsert|delete)\(/;

    const percorrer = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const pathLocal = path.join(dir, entry);
        if (statSync(pathLocal).isDirectory()) {
          percorrer(pathLocal);
          continue;
        }
        if (!entry.endsWith(".ts") || entry.includes(".test.")) continue;
        const source = readFileSync(pathLocal, "utf8");
        const writesBond = [...source.matchAll(/\.from\("user_organizations"\)/g)].some((m) =>
          WRITE.test(source.slice((m.index ?? 0) + m[0].length).trimStart()),
        );
        if (!writesBond) continue;
        if (!source.includes("@/lib/auth/short-lived-cache")) {
          problematicos.push(path.relative(ROOT, pathLocal));
        }
      }
    };

    percorrer(path.join(ROOT, "app"));
    percorrer(path.join(ROOT, "lib"));



    expect(problematicos).toEqual([]);
  });

  it("whoever records the person's metadata (updateUser) invalidates the user", async () => {
    const { readdirSync, statSync } = await import("node:fs");
    const WRITES_METADATA = /\.updateUser(ById)?\(/;

    const OUT = new Set(["app/actions/auth/updatePassword.ts"]);
    const seen: string[] = [];
    const problematicos: string[] = [];
    const percorrer = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const pathLocal = path.join(dir, entry);
        if (statSync(pathLocal).isDirectory()) {
          percorrer(pathLocal);
          continue;
        }
        if (!/\.tsx?$/.test(entry) || entry.includes(".test.")) continue;
        const source = readFileSync(pathLocal, "utf8");
        if (!WRITES_METADATA.test(source)) continue;
        const relativo = path.relative(ROOT, pathLocal).replaceAll("\\", "/");
        seen.push(relativo);
        if (OUT.has(relativo)) continue;
        if (!source.includes("@/lib/auth/short-lived-cache") || !/invalidateUser\(/.test(source)) {
          problematicos.push(relativo);
        }
      }
    };
    percorrer(path.join(ROOT, "app"));
    percorrer(path.join(ROOT, "lib"));


    expect(seen).toEqual(expect.arrayContaining(["app/actions/settings/switchLanguage.ts"]));
    expect(problematicos).toEqual([]);
  });

  it("whoever suspends or reactivates the company through RPC invalidates the organization (including charges)", async () => {
    const { readdirSync, statSync } = await import("node:fs");
    const CHANGES_STATE_OF_ORG = /\.rpc\(\s*"fn_(reativar_organizacao|suspender_organizacao|cobranca_suspender_se_devendo)"/;
    const seen: string[] = [];
    const problematicos: string[] = [];
    const percorrer = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const pathLocal = path.join(dir, entry);
        if (statSync(pathLocal).isDirectory()) {
          percorrer(pathLocal);
          continue;
        }
        if (!entry.endsWith(".ts") || entry.includes(".test.")) continue;
        const source = readFileSync(pathLocal, "utf8");
        if (!CHANGES_STATE_OF_ORG.test(source)) continue;
        seen.push(path.relative(ROOT, pathLocal).replaceAll("\\", "/"));
        if (!source.includes("@/lib/auth/short-lived-cache") || !/invalidateOrganization\(/.test(source)) {
          problematicos.push(path.relative(ROOT, pathLocal).replaceAll("\\", "/"));
        }
      }
    };
    percorrer(path.join(ROOT, "app"));
    percorrer(path.join(ROOT, "lib"));



    expect(seen).toEqual(
      expect.arrayContaining([
        "app/api/v1/admin/tenants/[id]/reactivate/route.ts",
        "app/api/v1/admin/tenants/[id]/suspend/route.ts",
        "lib/billing/owner.ts",
        "lib/billing/sync.ts",
      ]),
    );
    expect(problematicos).toEqual([]);
  });
});
