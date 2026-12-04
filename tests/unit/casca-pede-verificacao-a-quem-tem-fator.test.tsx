import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const U = "11111111-1111-4111-8111-111111111111";
const O = "22222222-2222-4222-8222-222222222222";

const h = vi.hoisted(() => ({
  caminho: "/app/inbox",

  semProxy: null as null | Record<string, string>,
  org: null as null | { orgId: string; role: string; interface_settings: null },
  politica: false,
}));

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/auth/server", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/auth/server")>();
  const user = {
    id: U,
    idioma: "pt-BR",
    is_platform_admin: false,
    support: null,
    organizations: [],
  };
  return {
    ...real,
    loadAuthUser: async () => user,
    requireAuth: async () => user,
    resolveActiveOrg: async () => h.org,
    requiresMfa: async () => h.politica,
  };
});


vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => {
    if (h.semProxy) return new Headers(h.semProxy);
    const { cabecalhosQueOProxyEntrega: headersThatProxyDelivery } = await import("./helpers/cabecalhos-do-proxy");
    return headersThatProxyDelivery(`https://crm.exemplo${h.caminho}`);
  },
}));
vi.mock("@supabase/ssr", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@supabase/ssr")>()),
  createServerClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: U } }, error: null }) },
    rpc: async () => ({ data: true, error: null }),
  }),
}));

vi.mock("next/navigation", () => ({
  redirect: (d: string) => {
    throw Object.assign(new Error(`REDIRECT:${d}`), { digest: `NEXT_REDIRECT;replace;${d};307;` });
  },
}));


vi.mock("@/lib/auth/poder-de-plataforma", () => ({ isActingWithPlatformAuthority: async () => false }));
vi.mock("@/lib/channels/health", () => ({ listDisconnectedConnections: async () => [] }));
vi.mock("@/lib/instalacao/modulos", () => ({ modulosLigados: async () => [] }));
vi.mock("@/lib/auth/vinculo-revogado", () => ({ wasAccessRevoked: async () => false }));
vi.mock("@/lib/branding/instalacao", () => ({ installationBranding: async () => null }));
vi.mock("@/lib/branding/saida", () => ({
  outputBranding: async () => ({ nome: "Deskcomm", logoUrl: null }),
}));
vi.mock("@/lib/branding/organizacao", () => ({
  resolveOrganizationBranding: () => ({
    name: "x",
    logoUrl: null,
    cor: "#000000",
    origens: { nome: "instalacao", logoUrl: "instalacao", cor: "instalacao" },
  }),
}));
vi.mock("@/app/actions/onboarding/_shared", () => ({
  loadOnboardingState: async () => ({ state: {}, onboardedAt: null }),
}));

type Factors = { status: string }[] | "falha";


function session(factors: Factors, level: string | null, paRow: unknown = null, deviceTrustworthy = false) {
  const query: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is"]) query[m] = () => query;
  query.maybeSingle = async () => ({ data: paRow, error: null });
  vi.mocked(createClient).mockResolvedValue({
    from: () => query,


    rpc: async () => ({ data: deviceTrustworthy, error: null }),
    auth: {


      getUser: async () =>
        factors === "falha"
          ? { data: { user: null }, error: new Error("GoTrue indisponível") }
          : {
              data: {
                user: {
                  id: U,
                  factors: factors.map((f) => ({ factor_type: "totp", status: f.status })),
                },
              },
              error: null,
            },
      mfa: {
        getAuthenticatorAssuranceLevel: async () => ({
          data: level === null ? null : { currentLevel: level },
          error: null,
        }),
      },
    },
  } as unknown as Awaited<ReturnType<typeof createClient>>);
}

function databaseOfOrganization() {
  const rows: Record<string, unknown> = {
    organizations: { onboarded_at: "2026-01-01", status: "active", settings: null, timezone: null },
  };
  vi.mocked(createAdminClient).mockReturnValue({
    from(t: string) {
      const r = async () => ({ data: rows[t] ?? null, error: null });
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "is", "order", "limit", "in"]) q[m] = () => q;
      q.maybeSingle = r;
      q.then = (ok: (v: unknown) => unknown, f: (e: unknown) => unknown) => r().then(ok, f);
      return q;
    },
  } as unknown as ReturnType<typeof createAdminClient>);
}


function thinks(inValue: unknown, name: string): ReactElement<Record<string, unknown>> | null {
  if (!inValue || typeof inValue !== "object") return null;
  if (Array.isArray(inValue)) {
    for (const child of inValue) {
      const r = thinks(child, name);
      if (r) return r;
    }
    return null;
  }
  const el = inValue as ReactElement<Record<string, unknown>>;
  const type = el.type as { name?: string } | string | undefined;
  if (typeof type === "function" && type.name === name) return el;
  return thinks(el.props?.children, name);
}

async function casca() {
  const { default: AppLayout } = await import("@/app/app/layout");
  return AppLayout({ children: null }) as Promise<ReactElement>;
}

beforeEach(() => {
  vi.clearAllMocks();
  h.caminho = "/app/inbox";
  h.semProxy = null;
  h.org = { orgId: O, role: "admin", interface_settings: null };
  h.politica = false;
  databaseOfOrganization();
});

describe("/app: whoever has the factor tries the session before seeing the shell", () => {
  it("factor checked + session aal1 → challenge, back to current path", async () => {
    session([{ status: "verified" }], "aal1");
    await expect(casca()).rejects.toThrow("REDIRECT:/login/mfa?next=%2Fapp%2Finbox");
  });

  it("the same without active organization (the other branch of the layout)", async () => {
    h.org = null;
    h.caminho = "/app";
    session([{ status: "verified" }], "aal1");
    await expect(casca()).rejects.toThrow("REDIRECT:/login/mfa?next=%2Fapp");
  });

  it.each(["//evil.example", "https://evil.example", "/\\evil.example"])(
    "x-pathname that did not come from the proxy (%j) → destination is /app",
    async (forged) => {
      h.semProxy = { "x-pathname": forged };
      session([{ status: "verified" }], "aal1");
      await expect(casca()).rejects.toThrow("REDIRECT:/login/mfa?next=%2Fapp");
    },
  );

  it("illegible warranty level counts as unproven (closed failure)", async () => {
    session([{ status: "verified" }], null);
    await expect(casca()).rejects.toThrow(/^REDIRECT:\/login\/mfa/);
  });

  it("fails to read factors: shell DOES NOT render (throws, as in routes)", async () => {
    session("falha", "aal1");
    await expect(casca()).rejects.toThrow("GoTrue indisponível");
  });

  it("control: no factor → render", async () => {
    session([], "aal1");
    await expect(casca()).resolves.toBeTruthy();
  });

  it("control: factor NOT checked does not count as subscribed → render", async () => {
    session([{ status: "unverified" }], "aal1");
    await expect(casca()).resolves.toBeTruthy();
  });

  it("control: checked factor + aal2 session → render", async () => {
    session([{ status: "verified" }], "aal2");
    const tree = await casca();
    expect(thinks(tree, "AppShell")).not.toBeNull();
    expect(thinks(tree, "MfaEnrollGate")).toBeNull();
  });

  it("trusted device (#3200): session aal1 recognized by bank → render", async () => {
    session([{ status: "verified" }], "aal1", null, true);
    const tree = await casca();
    expect(thinks(tree, "AppShell")).not.toBeNull();
  });

  it("control: policy requires it and there is no factor → the REGISTRATION blocker remains the same", async () => {
    h.politica = true;
    session([], "aal1");
    const gate = thinks(await casca(), "MfaEnrollGate");
    expect(gate).not.toBeNull();
    expect(gate?.props.enrolled).toBe(false);
  });
});

describe("/onboarding: same rule", () => {
  async function onboarding() {
    const { default: OnboardingLayout } = await import("@/app/onboarding/layout");
    return OnboardingLayout({ children: null });
  }

  it("factor checked + session aal1 → challenge", async () => {
    h.caminho = "/onboarding/welcome";
    session([{ status: "verified" }], "aal1");
    await expect(onboarding()).rejects.toThrow("REDIRECT:/login/mfa?next=%2Fonboarding%2Fwelcome");
  });

  it("control: no factor → render", async () => {
    session([], "aal1");
    await expect(onboarding()).resolves.toBeTruthy();
  });
});

describe("/admin: same rule, with platform policy turned off", () => {
  const row = { user_id: U, scope: "full", mfa_required: false, revoked_at: null };

  const challenge = (next: string) => ({
    code: "mfa_required",
    digest: `NEXT_REDIRECT;replace;/login/mfa?next=${encodeURIComponent(next)};307;`,
  });
  const TENANT = "44444444-4444-4444-8444-444444444444";
  async function stores() {
    const { requirePlatformAdmin } = await import("@/lib/auth/requirePlatformAdmin");
    return requirePlatformAdmin();
  }

  beforeEach(() => {
    h.caminho = "/admin";
  });

  it("factor checked + session aal1 → challenge", async () => {
    session([{ status: "verified" }], "aal1", row);
    await expect(stores()).rejects.toMatchObject(challenge("/admin"));
  });

  it("trusted device DOES NOT open platform panel (#3200): aal1 recognized → challenge", async () => {
    session([{ status: "verified" }], "aal1", row, true);
    await expect(stores()).rejects.toMatchObject(challenge("/admin"));
  });

  it("deep path of the panel → the challenge returns to itself", async () => {
    h.caminho = `/admin/tenants/${TENANT}`;
    session([{ status: "verified" }], "aal1", row);
    await expect(stores()).rejects.toMatchObject(challenge(`/admin/tenants/${TENANT}`));
  });

  it("path outside the panel (the URL of an API route) → destination is /admin", async () => {
    h.caminho = "/api/v1/admin/users";
    session([{ status: "verified" }], "aal1", row);
    await expect(stores()).rejects.toMatchObject(challenge("/admin"));
  });

  it.each([
    "//evil.example/admin",
    "https://evil.example/admin",
    "/admin/\\evil.example",
    "/admin/x\ty",
  ])("x-pathname that did not come from the proxy (%j) → destination is /admin", async (forged) => {
    h.semProxy = { "x-pathname": forged };
    session([{ status: "verified" }], "aal1", row);
    await expect(stores()).rejects.toMatchObject(challenge("/admin"));
  });

  it("control: no factor → enter", async () => {
    session([], "aal1", row);
    await expect(stores()).resolves.toMatchObject({ platformAdmin: { scope: "full" } });
  });

  it("control: factor NOT checked → enters", async () => {
    session([{ status: "unverified" }], "aal1", row);
    await expect(stores()).resolves.toMatchObject({ platformAdmin: { scope: "full" } });
  });

  it("control: factor checked + session aal2 → enter", async () => {
    session([{ status: "verified" }], "aal2", row);
    await expect(stores()).resolves.toMatchObject({ platformAdmin: { scope: "full" } });
  });

  it("control: policy demands + aal1 → challenge, as before", async () => {
    session([], "aal1", { ...row, mfa_required: true });
    await expect(stores()).rejects.toMatchObject(challenge("/admin"));
  });
});
