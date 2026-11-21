import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const locale = vi.hoisted(() => ({ valor: "es" as string | null }));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: { user: { email: "x@exemplo.com", user_metadata: { locale: locale.valor } } },
      }),
    },
  }),
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, getAll: () => [] }),
}));
vi.mock("@/app/actions/auth/signOut", () => ({ signOut: async () => {} }));
vi.mock("@/lib/branding/saida", () => ({
  emailDeSuporte: async () => "suporte@exemplo.com",
  marcaDaSaida: async () => ({
    nome: "Produto",
    logoUrl: null,
    accent: "#5b5bd6",
    accentFg: "#ffffff",
    origens: { nome: "padrao", cor: "#5b5bd6" },
  }),
}));
vi.mock("@/lib/branding", () => ({ branding: () => ({ name: "Produto" }) }));
vi.mock("@/lib/auth/rate-limit", () => ({
  authRateLimited: async () => false,
  AUTH_LIMITS: { invite_accept: {} },
}));
vi.mock("@/lib/auth/invite-token", () => ({ verifyInviteToken: () => null }));

vi.mock("@/lib/auth/server", () => ({
  requireAuth: async () => ({
    id: "u",
    email: "x@exemplo.com",
    is_platform_admin: false,
    support: null,
    idioma: locale.valor === "es" ? "es" : "pt-BR",
    organizations: [{ organization_id: "o", organization_name: "Business", role: "admin" }],
  }),
  orgAtivaSemPortao: async () => ({ orgId: "o", name: "Business", role: "admin", org_status: "suspended" }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({ select: () => ({ in: async () => ({ data: [{ id: "o", status: "suspended" }], error: null }) }) }),
  }),
}));
vi.mock("@/app/app/lgpd/requests/RequestsTable", () => ({ RequestsTable: () => null }));
vi.mock("@/app/app/lgpd/requests/[id]/_client", () => ({ LgpdRequestDetail: () => null }));
vi.mock("@/app/onboarding/_components/OutrasOrganizacoes", () => ({ OutrasOrganizacoes: () => null }));

const TELAS: Array<[string, () => Promise<ReactElement>]> = [
  ["/403", async () => (await import("@/app/403/page")).default()],
  ["/500", async () => (await import("@/app/500/page")).default()],
  [
    "/account-suspended",
    async () =>
      (await import("@/app/account-suspended/page")).default({ searchParams: Promise.resolve({}) }),
  ],
  ["/acesso-revogado", async () => (await import("@/app/acesso-revogado/page")).default()],
  ["/admin/forbidden", async () => (await import("@/app/admin/forbidden/page")).default()],
  [
    "/legal (layout)",
    async () => (await import("@/app/legal/layout")).default({ children: null }),
  ],
  [
    "/team/accept-invite/[token]",
    async () =>
      (await import("@/app/team/accept-invite/[token]/page")).default({
        params: Promise.resolve({ token: "qualquer" }),
      }),
  ],
];

describe("tela fora do app: o lang do documento é o idioma em que ela foi escrita", () => {
  beforeEach(() => {
    // O que o layout raiz entrega antes da hidratação.
    document.documentElement.lang = "pt-BR";
  });

  it.each(TELAS)("%s: the lang stays English-only", async (_rota, montar) => {
    locale.valor = "en";
    const emEspanhol = render(await montar());
    const textoEs = emEspanhol.container.textContent;
    expect(document.documentElement.lang).toBe("en");
    emEspanhol.unmount();

    locale.valor = "pt-BR";
    const fallbackEnglish = render(await montar());
    expect(document.documentElement.lang).toBe("en");
    expect(fallbackEnglish.container.textContent).toBe(textoEs);
  });
});
