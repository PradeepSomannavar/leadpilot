import type { ReactElement, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const adminClient = { marcador: "admin-client-do-teste" };
const customerOfSession = { marcador: "cliente-da-sessao-do-teste" };
const connectionsSeam = [
  { id: "sess-1", apelido: "Sales", status: "FAILED" },
  { id: "sess-2", apelido: "Suporte", status: "SCAN_QR_CODE" },
];
const listConnectionsFalls = vi.fn(async () => connectionsSeam);

vi.mock("@/lib/channels/health", () => ({
  listDisconnectedConnections: (...args: unknown[]) => listConnectionsFalls(...(args as [])),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => adminClient }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => customerOfSession }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: async () => ({
    id: "user-1",
    idioma: "pt-BR",
    is_platform_admin: false,
    support: null,
    organizations: [],
  }),
  resolveActiveOrg: async () => ({ orgId: "org-1", role: "admin", interface_settings: null }),
  isMfaEnrolled: async () => true,
  requireMfaProof: async () => {},
  requiresMfa: async () => false,
}));
vi.mock("@/lib/auth/revoked-membership", () => ({ wasAccessRevoked: async () => false }));
vi.mock("next/navigation", () => ({
  redirect: (destination: string) => {
    throw new Error(`redirect inesperado para ${destination}`);
  },
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("@/lib/branding/installation", () => ({ installationBranding: async () => ({}) }));
vi.mock("@/lib/branding/organization", () => ({
  resolveOrganizationBranding: () => ({
    name: "Deskcomm",
    logoUrl: null,
    cor: "#000000",
    origens: { nome: "instalacao", logoUrl: "instalacao", cor: "instalacao" },
  }),
}));

Object.assign(adminClient, {
  from: () => ({
    select: () => ({
      eq: () => ({ maybeSingle: async () => ({ data: { onboarded_at: "2026-01-01", status: "active", settings: null } }) }),
    }),
  }),
});

function find(inValue: ReactNode, target: unknown): ReactElement | null {
  if (!inValue || typeof inValue !== "object") return null;
  if (Array.isArray(inValue)) {
    for (const child of inValue) {
      const findLocal = find(child as ReactNode, target);
      if (findLocal) return findLocal;
    }
    return null;
  }
  const element = inValue as ReactElement<{ children?: ReactNode }>;
  if (element.type === target) return element;
  return find(element.props?.children, target);
}

beforeEach(() => {
  listConnectionsFalls.mockClear();
});

describe("the dropped connection strip", () => {
  it("receives EXACTLY what seam returned — not a list assembled on the screen", async () => {
    const { ConnectionDownBanner: ConnectionCaidaBanner } = await import("@/components/app/DownConnectionBanner");
    const { default: AppLayout } = await import("@/app/app/layout");

    const tree = (await AppLayout({ children: null })) as ReactElement;

    const range = find(tree, ConnectionCaidaBanner) as ReactElement<{
      caidas: unknown;
    }> | null;
    expect(range, "o layout não renderizou a faixa de conexão caída").not.toBeNull();
    expect(range!.props.caidas).toBe(connectionsSeam);
  });

  it("asks seam with the SESSION client and the active organization", async () => {
    const { default: AppLayout } = await import("@/app/app/layout");
    await AppLayout({ children: null });

    expect(listConnectionsFalls).toHaveBeenCalledTimes(1);
    expect(listConnectionsFalls).toHaveBeenCalledWith(customerOfSession, "org-1");
    expect(listConnectionsFalls).not.toHaveBeenCalledWith(adminClient, "org-1");
  });
});
