import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { ORG, CONVERSA, OUTRA_CONVERSA, CONVERSA_ROW } = vi.hoisted(() => {
  const ORG = "00000000-0000-4000-8000-0000000000aa";
  const CONVERSA = "00000000-0000-4000-8000-0000000000cc";
  const OUTRA_CONVERSA = "00000000-0000-4000-8000-0000000000dd";
  const CONTATO = "00000000-0000-4000-8000-0000000000c1";
  return {
    ORG,
    CONVERSA,
    OUTRA_CONVERSA,
    CONTATO,
    CONVERSA_ROW: {
      id: CONVERSA,
      organization_id: ORG,
      contact_id: CONTATO,
      // Fechada: e o caso do CI — nenhuma aba da Fila a devolve, entao a lista
      // jamais traria este objeto, por mais que se esperasse por ela.
      status: "closed",
      tags: [],
      contacts: {
        id: CONTATO,
        display_name: "Cliente Encerramento",
        name: null,
        phone_number: "+5511999887666",
        tags: [],
      },
    },
  };
});

const get = vi.fn(async (bruta?: string): Promise<unknown> => {
  const url = bruta ?? "";
  if (url.startsWith("/api/v1/conversations?")) {
    // A lista NUNCA responde, de propósito: era ela que o gate esperava.
    return new Promise(() => {});
  }
  if (url === `/api/v1/conversations/${CONVERSA}`) {
    return { data: CONVERSA_ROW };
  }
  if (url === `/api/v1/conversations/${OUTRA_CONVERSA}`) {
    return { data: { ...CONVERSA_ROW, id: OUTRA_CONVERSA } };
  }
  if (url === "/api/v1/ai/automatico-ativo") return { data: { ativo: false } };
  if (url === "/api/v1/conversations/counts") return { data: {} };
  if (url === "/api/v1/conversation-tags") return { data: [] };
  return { data: [] };
});

vi.mock("@/lib/api/client", () => ({ apiClient: { get: (url: string) => get(url) } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/lib/supabase/browser", () => ({
  prepareRealtimeAuthentication: vi.fn().mockResolvedValue(undefined),
  createClient: () => ({
    channel: () => ({ on: () => ({ subscribe: () => ({}) }), subscribe: () => ({}) }),
    removeChannel: () => {},
  }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/app/inbox",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ user: { id: "u-1", role: "admin" }, activeOrg: { orgId: ORG } }),
  usePermission: () => true,
}));
vi.mock("@/hooks/inbox/useMarkAsRead", () => ({ useMarkAsRead: () => undefined }));
vi.mock("@/hooks/inbox/useClaimConversation", () => ({
  useClaimConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useCloseConversation", () => ({
  useCloseConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));

/** O painel do contato vira sonda: ele diz de QUAL conversa recebeu objeto. */
vi.mock("@/components/inbox/CRMSidePanel", () => ({
  CRMSidePanel: ({ conversation }: { conversation: { id: string } | null }) => (
    <div data-testid="painel">{conversation ? conversation.id : "sem-conversa"}</div>
  ),
}));
vi.mock("@/components/inbox/ConversationList", () => ({
  ConversationList: ({ onSelect }: { onSelect: (id: string) => void }) => (
    <>
      <button onClick={() => onSelect(CONVERSA)}>Abrir cliente</button>
      <button onClick={() => onSelect(OUTRA_CONVERSA)}>Abrir outro cliente</button>
    </>
  ),
}));
vi.mock("@/components/inbox/InboxFilters", () => ({ InboxFilters: () => null }));
vi.mock("@/components/inbox/ChatThread", () => ({ ChatThread: () => null }));
vi.mock("@/components/inbox/Composer", () => ({ Composer: () => null }));
vi.mock("@/components/inbox/ConversationHeader", () => ({ ConversationHeader: () => null }));
vi.mock("@/components/inbox/RetentionNotice", () => ({ RetentionNotice: () => null }));
vi.mock("@/components/inbox/InboxKeyboardShortcuts", () => ({
  InboxKeyboardShortcuts: () => null,
}));
vi.mock("@/components/inbox/ShortcutsHelpDialog", () => ({ ShortcutsHelpDialog: () => null }));
vi.mock("@/components/inbox/JanelaFechadaAviso", () => ({ JanelaFechadaAviso: () => null }));

import { InboxLayout } from "@/components/inbox/InboxLayout";

function montar() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <InboxLayout initialSelectedId={CONVERSA} />
    </QueryClientProvider>,
  );
}

describe("deep-link para conversa fora do filtro", () => {
  beforeEach(() => {
    get.mockClear();
    window.history.replaceState(null, "", "/app/inbox");
  });

  it("pede a conversa por id SEM esperar a lista responder", async () => {
    montar();
    await waitFor(() =>
      expect(get.mock.calls.map((c) => c[0])).toContain(`/api/v1/conversations/${CONVERSA}`),
    );
    await waitFor(() =>
      expect(get.mock.calls.some((c) => (c[0] ?? "").startsWith("/api/v1/conversations?"))).toBe(
        true,
      ),
    );
  });

  it("entrega a conversa ao painel do contato com a lista ainda no ar", async () => {
    montar();
    await waitFor(() => expect(screen.getByTestId("painel")).toHaveTextContent(CONVERSA));
  });

  it("gera link por conversa e acompanha a volta do navegador", async () => {
    window.history.replaceState(null, "", "/app/inbox?filter=all");
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tela = render(
      <QueryClientProvider client={qc}>
        <InboxLayout />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Abrir cliente" }));
    expect(window.location.pathname + window.location.search).toBe(
      `/app/inbox?filter=all&id=${CONVERSA}`,
    );
    await waitFor(() => expect(screen.getByTestId("painel")).toHaveTextContent(CONVERSA));

    fireEvent.click(screen.getByRole("button", { name: "Abrir outro cliente" }));
    expect(window.location.pathname + window.location.search).toBe(
      `/app/inbox?filter=all&id=${OUTRA_CONVERSA}`,
    );
    await waitFor(() => expect(screen.getByTestId("painel")).toHaveTextContent(OUTRA_CONVERSA));

    // Simula as duas entradas anteriores que o botão Voltar restaura.
    window.history.replaceState(null, "", `/app/inbox?filter=all&id=${CONVERSA}`);
    tela.rerender(
      <QueryClientProvider client={qc}>
        <InboxLayout />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("painel")).toHaveTextContent(CONVERSA));

    window.history.replaceState(null, "", "/app/inbox?filter=all");
    tela.rerender(
      <QueryClientProvider client={qc}>
        <InboxLayout />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("painel")).toHaveTextContent("sem-conversa"));
  });
});
