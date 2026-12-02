import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const spy = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn(), post: vi.fn() }));

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: spy.get, patch: spy.patch, post: spy.post },
}));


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

const PHRASE_FALSE = "No open notifications";

const PHRASE_TRUE = "The notification center is for the people who handle conversations";

const EXPLANATION_STATE_EMPTY = "When the assistant needs you, the notification appears here.";

function user(): AuthUser {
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

function build(role: Role) {
  const customer = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider user={user()} activeOrg={org(role)}>
      <QueryClientProvider client={customer}>
        <AgentInboxList canResolve={ROLE_RANK[role] >= ROLE_RANK.agent} />
      </QueryClientProvider>
    </AuthProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();


  spy.get.mockResolvedValue({ data: { items: [], open_count: 0 } });
});

describe("the Notice Center doesn't lie to those who don't reach it", () => {
  it("attendant (agent) remains in LEGITIMATE empty state — and the Central is polled", async () => {
    build("agent");

    await waitFor(() => expect(spy.get).toHaveBeenCalledTimes(1));
    expect(spy.get.mock.calls[0]?.[0]).toContain("/api/v1/ai/inbox");

    expect(await screen.findByText(PHRASE_FALSE)).toBeVisible();
    expect(screen.getByText(EXPLANATION_STATE_EMPTY)).toBeVisible();
    expect(
      screen.queryByText(PHRASE_TRUE),
      "a frase feita para quem NÃO alcança apareceu para quem alcança",
    ).toBeNull();
  });

  it("viewer (rank below minimum) DOES NOT read 'No open warnings'", async () => {
    build("viewer");

    expect(await screen.findByText(PHRASE_TRUE)).toBeVisible();
    expect(
      screen.queryByText(PHRASE_FALSE),
      "a tela afirmou que não há aviso aberto para quem não pode ver aviso nenhum",
    ).toBeNull();
    expect(screen.queryByText("No resolved notifications")).toBeNull();
    expect(screen.queryByText(EXPLANATION_STATE_EMPTY)).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();

    expect(spy.get).not.toHaveBeenCalled();
  });
});
