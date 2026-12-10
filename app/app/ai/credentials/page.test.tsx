import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const {
  requireAuthMock,
  resolveActiveOrgMock,
  createClientMock,
  moduloLigadoMock: moduleEnabledMock,
  criarSessaoPkceMock: createPkceSessionMock,
} = vi.hoisted(() => ({
  requireAuthMock: vi.fn(),
  resolveActiveOrgMock: vi.fn(),
  createClientMock: vi.fn(),
  moduloLigadoMock: vi.fn(),
  criarSessaoPkceMock: vi.fn(),
}));

vi.mock("@/lib/auth/server", () => ({
  requireAuth: requireAuthMock,
  resolveActiveOrg: resolveActiveOrgMock,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/installation/modulos", () => ({ isModuleEnabled: moduleEnabledMock }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/ai/gateway-binding", () => ({ resolvePointModel: async () => null }));
vi.mock("@/lib/ai/points/pkce-da-assinatura", () => ({
  createPkceSession: createPkceSessionMock,
  generateSiwcNonce: () => "nonce-de-teste",
  SIWC_DYNAMIC_CLIENT: "cliente-dinamico",
}));
vi.mock("@/lib/ai/credentials/login-codex", () => ({ readCodexLogin: async () => null }));
vi.mock("@/lib/ai/credentials/host-siwc", () => ({ readOrCreateSiwcHostId: async () => "host-1" }));
vi.mock("@/lib/calendar/google/estado", () => ({ issueState: () => "estado-assinado" }));
vi.mock("./_components/CredentialsList", () => ({ CredentialsList: () => null }));
vi.mock("./_components/LoginCodexDashboard", () => ({
  CodexLoginPanel: () => <div data-testid="painel-login-codex" />,
}));

import CredentialsPage from "./page";

const ORG = "33333333-3333-4333-8333-333333333333";

/** Minimal Supabase query chain used by this screen (select/eq/order/…). */
function testClient(tables: Record<string, unknown>) {
  const chain = (table: string) => {
    const target = tables[table] ?? [];
    const same = () => object;
    const object = {
      select: same,
      eq: same,
      is: same,
      limit: same,
      order: async () => ({ data: target, error: null }),
      in: async () => ({ data: target, error: null }),
      maybeSingle: async () => ({ data: target, error: null }),
    };
    return object;
  };
  return { from: (table: string) => chain(table) };
}

function preparar({ ligado: enabled }: { ligado: boolean }) {
  requireAuthMock.mockResolvedValue({
    id: "11111111-1111-4111-8111-111111111111",
    idioma: "pt-BR",
    is_platform_admin: false,
    support: false,
  });
  resolveActiveOrgMock.mockResolvedValue({ orgId: ORG, role: "admin" });
  moduleEnabledMock.mockResolvedValue(enabled);
  createPkceSessionMock.mockReturnValue({ url: "https://exemplo.invalid/auth", codeVerifier: "verifier" });
  createClientMock.mockReturnValue(
    testClient({ organizations: { settings: {} } }),
  );
}

describe("#4438 AI › Credentials — ChatGPT subscription guidance", () => {
  it("explains what the disabled feature does, where to enable it, and whom to ask", async () => {
    preparar({ ligado: false });

    render(await CredentialsPage());

    const notice = screen.getByTestId("aviso-login-codex-desligado");
    // (a) What the subscription does.
    expect(notice, "o aviso não diz o que a assinatura do ChatGPT faz").toHaveTextContent(
      /ChatGPT subscription/i,
    );
    expect(notice).toHaveTextContent(/When on, the ChatGPT subscription lets the agent reply using your company's ChatGPT account, instead of an organization API key\./i);
    // (b) That it is off by default.
    expect(notice, "o aviso não diz que o recurso vem desligado de fábrica").toHaveTextContent(
      /off/i,
    );
    expect(notice).toHaveTextContent(/This feature is off by default:/i);
    // (c) Where to enable it.
    expect(notice, "o aviso não diz onde o recurso se liga").toHaveTextContent(/Optional features/i);
    expect(notice).toHaveTextContent("/admin/sistema");
    // (d) Non-admins need to ask an administrator.
    expect(notice, "o aviso não diz a quem pedir").toHaveTextContent(/ask that person to turn the feature on/i);
    // Keep the panel hidden: while disabled, nobody can connect an account (#1672).
    expect(screen.queryByTestId("painel-login-codex")).toBeNull();
  });

  it("shows the panel without the notice when the feature is enabled", async () => {
    preparar({ ligado: true });

    render(await CredentialsPage());

    expect(screen.getByTestId("painel-login-codex")).toBeInTheDocument();
    expect(
      screen.queryByTestId("aviso-login-codex-desligado"),
      "o aviso apareceu com o recurso LIGADO — quem já usa o recurso veria um aviso de recurso desligado",
    ).toBeNull();
  });
});
