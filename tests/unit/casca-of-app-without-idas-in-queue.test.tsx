import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({
  redirect: (destination: string) => {
    throw new Error(`redirect inesperado para ${destination}`);
  },
}));
vi.mock("@/lib/channels/health", () => ({ listDisconnectedConnections: vi.fn(async () => []) }));
vi.mock("@/lib/installation/modules", () => ({ enabledModules: async () => [] }));
vi.mock("@/lib/auth/revoked-membership", () => ({ wasAccessRevoked: async () => false }));
vi.mock("@/lib/branding/installation", () => ({ installationBranding: async () => ({}) }));
vi.mock("@/lib/branding/organization", () => ({
  resolveOrganizationBranding: () => ({
    name: "Deskcomm",
    logoUrl: null,
    cor: "#000000",
    origens: { nome: "instalacao", logoUrl: "instalacao", cor: "instalacao" },
  }),
}));

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";


function portao() {
  let release!: () => void;
  const open = new Promise<void>((r) => {
    release = r;
  });
  return { aberto: open, soltar: release };
}


async function escoar() {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
}

function customerFalse(options: {
  pedidos: string[];
  seguradas: string[];
  aberto: Promise<void>;
  linhas?: Record<string, unknown>;
}) {
  const { pedidos: orders, seguradas, aberto: open, linhas: rows = {} } = options;
  return {
    from(table: string) {
      orders.push(table);
      const answer = async (single: boolean) => {
        if (seguradas.includes(table)) await open;
        const data = rows[table];
        return { data: single ? (data ?? null) : (data ?? []), error: null };
      };
      const query: Record<string, unknown> = {};
      for (const metodo of ["select", "eq", "is", "order", "limit", "in"]) {
        query[metodo] = () => query;
      }
      query.maybeSingle = () => answer(true);
      query.then = (ok: (v: unknown) => unknown, failure: (e: unknown) => unknown) =>
        answer(false).then(ok, failure);
      return query;
    },
  };
}

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
});

describe("the /app shell triggers independent readings together", () => {
  it("loadAuthUser: tracking context does not expect permissions", async () => {
    const orders: string[] = [];
    const { aberto: open, soltar: release } = portao();
    const rpc = vi.fn(async () => ({ data: null, error: null }));
    vi.mocked(createClient).mockResolvedValue({
      ...customerFalse({ pedidos: orders, seguradas: ["platform_admins", "user_organizations"], aberto: open }),
      rpc,
      auth: {
        getUser: async () => ({ data: { user: { id: USER_ID, user_metadata: {} } }, error: null }),
      },
    } as unknown as Awaited<ReturnType<typeof createClient>>);

    const { loadAuthUser } = await import("@/lib/auth/server");
    const user = loadAuthUser();
    await escoar();

    expect(orders).toEqual(expect.arrayContaining(["platform_admins", "user_organizations"]));
    expect(rpc, "fn_support_context esperou as permissões em fila").toHaveBeenCalledWith(
      "fn_support_context",
    );

    release();
    await expect(user).resolves.toMatchObject({ id: USER_ID, support: null });
  });

  it("MFA policy: the company's reading does not wait for the platform's", async () => {
    const orders: string[] = [];
    const { aberto: open, soltar: release } = portao();
    vi.mocked(createAdminClient).mockReturnValue(
      customerFalse({ pedidos: orders, seguradas: ["platform_admins"], aberto: open }) as unknown as ReturnType<
        typeof createAdminClient
      >,
    );

    const { mfaRequirement: exigenciaOfMfa } = await import("@/lib/auth/server");
    const exigencia = exigenciaOfMfa("admin", true, USER_ID, ORG_ID);
    await escoar();

    expect(orders).toContain("platform_admins");
    expect(orders, "organizations esperou platform_admins em fila").toContain("organizations");

    release();
    await expect(exigencia).resolves.toBeDefined();
  });

  it("AppLayout: Extension theme does not wait for batch of org queries", async () => {
    const orders: string[] = [];
    const { aberto: open, soltar: release } = portao();
    vi.mocked(createAdminClient).mockReturnValue(
      customerFalse({
        pedidos: orders,
        seguradas: ["organizations"],
        aberto: open,
        linhas: { organizations: { onboarded_at: "2026-01-01", status: "active", settings: null } },
      }) as unknown as ReturnType<typeof createAdminClient>,
    );
    vi.doMock("@/lib/auth/server", () => ({
      loadAuthUser: async () => ({
        id: USER_ID,
        idioma: "pt-BR",
        is_platform_admin: false,
        support: null,
        organizations: [],
      }),
      resolveActiveOrg: async () => ({ orgId: ORG_ID, role: "admin", interface_settings: null }),
      isMfaEnrolled: async () => true,
      requireMfaProof: async () => {},
      requiresMfa: async () => false,
    }));

    const { default: AppLayout } = await import("@/app/app/layout");
    const tree = AppLayout({ children: null });
    await escoar();

    expect(orders).toContain("organizations");
    expect(orders, "o tema de extensão esperou o lote em fila").toContain(
      "organization_extensions",
    );

    release();
    await expect(tree as Promise<ReactElement>).resolves.toBeTruthy();
    vi.doUnmock("@/lib/auth/server");
  });
});
