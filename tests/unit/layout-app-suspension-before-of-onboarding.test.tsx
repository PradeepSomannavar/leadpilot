import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ linha: null as unknown, erro: null as unknown }));
const adminClient = {
  from: () => ({
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.linha, error: state.erro }) }) }),
  }),
};
vi.mock("@/lib/channels/health", () => ({ listDisconnectedConnections: async () => [] }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => adminClient }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: async () => ({ id: "user-1", idioma: "pt-BR", is_platform_admin: false, support: null, organizations: [] }),
  resolveActiveOrg: async () => ({ orgId: "org-1", role: "admin", interface_settings: null }),
  isMfaEnrolled: async () => true,
  requireMfaProof: async () => {},
  requiresMfa: async () => false,
}));
vi.mock("@/lib/auth/revoked-membership", () => ({ wasAccessRevoked: async () => false }));
vi.mock("next/navigation", () => ({
  redirect: (destination: string) => {
    throw new Error(`redirect:${destination}`);
  },
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, getAll: () => [] }) }));
vi.mock("@/lib/branding/installation", () => ({ installationBranding: async () => ({}) }));
vi.mock("@/lib/branding/organization", () => ({
  resolveOrganizationBranding: () => ({
    name: "Deskcomm", logoUrl: null, cor: "#000000",
    origens: { nome: "instalacao", logoUrl: "instalacao", cor: "instalacao" },
  }),
}));

beforeEach(() => {
  state.linha = { onboarded_at: "2026-01-01", status: "active", settings: null };
  state.erro = null;
});

describe("/app × org layout stop", () => {
  it("suspended org that never finished onboarding goes to /account-suspended, not /onboarding", async () => {
    state.linha = { onboarded_at: null, status: "suspended", settings: null };
    const { default: AppLayout } = await import("@/app/app/layout");
    await expect(AppLayout({ children: null })).rejects.toThrow("redirect:/account-suspended");
  });

  it("reading organizations failing LAUNCH instead of rendering shell", async () => {
    state.linha = null;
    state.erro = { message: "connection reset" };
    const { default: AppLayout } = await import("@/app/app/layout");
    await expect(AppLayout({ children: null })).rejects.toThrow(/organizacao_ilegivel/);
  });

  it("CONTROL: active and onboarded org renders", async () => {
    const { default: AppLayout } = await import("@/app/app/layout");
    await expect(AppLayout({ children: null })).resolves.toBeTruthy();
  });
});
