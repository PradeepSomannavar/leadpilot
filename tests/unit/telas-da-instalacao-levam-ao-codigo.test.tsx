import { beforeEach, describe, expect, it, vi } from "vitest";

import { createClient } from "@/lib/supabase/server";

const U = "11111111-1111-4111-8111-111111111111";
const O = "22222222-2222-4222-8222-222222222222";

const h = vi.hoisted(() => ({
  caminho: "/app/extensions",
  plataforma: true,
}));

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { settings: {} }, error: null }) }) }),
    }),
  }),
}));
vi.mock("@/lib/auth/server", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/auth/server")>();
  const user = () => ({
    id: U,
    idioma: "pt-BR",
    is_platform_admin: h.plataforma,
    support: null,
    organizations: [],
  });
  return {
    ...real,
    loadAuthUser: async () => user(),
    requireAuth: async () => user(),
    resolveActiveOrg: async () => ({ orgId: O, role: "admin", interface_settings: null }),
  };
});
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => {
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
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  redirect: (d: string) => {
    throw Object.assign(new Error(`REDIRECT:${d}`), { digest: `NEXT_REDIRECT;replace;${d};307;` });
  },
}));
vi.mock("@/components/extensions/ExtensionsManager", () => ({ ExtensionsManager: () => null }));
vi.mock("@/app/app/settings/atualizacao/_components/UpdatePanel", () => ({ UpdatePanel: () => null }));

function session(level: "aal1" | "aal2", confiada = true) {
  vi.mocked(createClient).mockResolvedValue({
    rpc: async () => ({ data: confiada, error: null }),
    auth: {
      getUser: async () => ({
        data: { user: { id: U, factors: [{ factor_type: "totp", status: "verified" }] } },
        error: null,
      }),
      mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: level }, error: null }) },
    },
  } as unknown as Awaited<ReturnType<typeof createClient>>);
}

async function extensions() {
  h.caminho = "/app/extensions";
  const { default: Page } = await import("@/app/app/extensions/page");
  return Page();
}

async function serverMcp() {
  h.caminho = "/app/settings/servidor-mcp-externo";
  const { default: Page } = await import("@/app/app/settings/servidor-mcp-externo/page");
  return Page();
}

async function update() {
  h.caminho = "/app/settings/atualizacao";
  const { default: Page } = await import("@/app/app/settings/atualizacao/page");
  return Page();
}

beforeEach(() => {
  vi.clearAllMocks();
  h.plataforma = true;
});

describe("installation owner who signed in via the trusted device", () => {
  it("Extensions takes you to the code, back to the screen itself", async () => {
    session("aal1");
    await expect(extensions()).rejects.toThrow("REDIRECT:/login/mfa?next=%2Fapp%2Fextensions");
  });

  it("External MCP server leads to the code, back to the screen itself", async () => {
    session("aal1");
    await expect(serverMcp()).rejects.toThrow(
      "REDIRECT:/login/mfa?next=%2Fapp%2Fsettings%2Fservidor-mcp-externo",
    );
  });

  it("System update takes you to the code, back to the screen itself", async () => {
    session("aal1");
    await expect(update()).rejects.toThrow(
      "REDIRECT:/login/mfa?next=%2Fapp%2Fsettings%2Fatualizacao",
    );
  });
});

describe("controls: whoever should not go to the code opens the screen", () => {
  it("the owner with the code tested in this session (aal2)", async () => {
    session("aal2");
    await expect(extensions()).resolves.toBeTruthy();
    await expect(serverMcp()).resolves.toBeTruthy();
    await expect(update()).resolves.toBeTruthy();
  });

  it("who does not own the installation, on the trusted device (his actions do not use the strict rule)", async () => {
    h.plataforma = false;
    session("aal1");
    await expect(extensions()).resolves.toBeTruthy();

    await expect(update()).rejects.toThrow("NOT_FOUND");
  });
});
