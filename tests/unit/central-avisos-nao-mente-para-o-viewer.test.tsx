import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const espiao = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn(), post: vi.fn() }));

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: espiao.get, patch: espiao.patch, post: espiao.post },
}));
// O `AuthProvider` real renderiza `<Providers>` (react-query, tema…) e instancia
// o client do browser. Nada disso participa da decisão sob teste.
vi.mock("@/app/providers", () => ({
  Providers: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({ auth: { refreshSession: vi.fn() } }),
  resetRealtimeAuthentication: vi.fn(),
}));

import { AgentInboxList } from "@/app/app/ai/inbox/_components/AgentInboxList";
import { AuthProvider } from "@/hooks/auth/AuthProvider";
import { ROLE_RANK, type ActiveOrg, type AuthUser, type Role } from "@/lib/auth/types";

const ORG = "11111111-1111-4111-8111-111111111111";
/** A frase que mente para quem não alcança a Central. */
const FRASE_FALSA = "No open notifications";
/** A frase que diz o que é verdade. */
const FRASE_VERDADEIRA = "The notification center is for the people who handle conversations";
/** A segunda linha do estado vazio legítimo, que só quem alcança deve ler. */
const EXPLICACAO_DO_ESTADO_VAZIO = "When the assistant needs you, the notification appears here.";

function usuario(): AuthUser {
  return {
    id: "22222222-2222-4222-8222-222222222222",
    email: "quem@exemplo.com",
    full_name: "Quem Testa",
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en",
    organizations: [],
  } as AuthUser;
}

function org(role: Role): ActiveOrg {
  return { orgId: ORG, name: "Org de teste", role };
}

function montar(role: Role) {
  const cliente = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider user={usuario()} activeOrg={org(role)}>
      <QueryClientProvider client={cliente}>
        <AgentInboxList canResolve={ROLE_RANK[role] >= ROLE_RANK.agent} />
      </QueryClientProvider>
    </AuthProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  // A API responderia isto — "nenhum aviso" na organização: é justamente o dado
  // que NÃO pode virar frase de tela para quem o papel não deixa ver.
  espiao.get.mockResolvedValue({ data: { items: [], open_count: 0 } });
});

describe("a Central de avisos não mente para quem não a alcança", () => {
  it("atendente (agent) segue com o estado vazio LEGÍTIMO — e a Central é sondada", async () => {
    montar("agent");

    await waitFor(() => expect(espiao.get).toHaveBeenCalledTimes(1));
    expect(espiao.get.mock.calls[0]?.[0]).toContain("/api/v1/ai/inbox");

    expect(await screen.findByText(FRASE_FALSA)).toBeVisible();
    expect(screen.getByText(EXPLICACAO_DO_ESTADO_VAZIO)).toBeVisible();
    expect(
      screen.queryByText(FRASE_VERDADEIRA),
      "a frase feita para quem NÃO alcança apareceu para quem alcança",
    ).toBeNull();
  });

  it("viewer (rank abaixo do mínimo) NÃO lê 'Nenhum aviso em aberto'", async () => {
    montar("viewer");

    expect(await screen.findByText(FRASE_VERDADEIRA)).toBeVisible();
    expect(
      screen.queryByText(FRASE_FALSA),
      "a tela afirmou que não há aviso aberto para quem não pode ver aviso nenhum",
    ).toBeNull();
    expect(screen.queryByText("No resolved notifications")).toBeNull();
    expect(screen.queryByText(EXPLICACAO_DO_ESTADO_VAZIO)).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
    // E nem sonda a Central: a leitura é desabilitada e a API recusaria com 403.
    expect(espiao.get).not.toHaveBeenCalled();
  });
});
