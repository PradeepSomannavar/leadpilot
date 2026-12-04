import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { ORG, CONVERSA: CONVERSATION, OUTRA_CONVERSA: OTHER_CONVERSATION, CONVERSA_ROW: CONVERSATION_ROW } = vi.hoisted(() => {
  const ORG = "00000000-0000-4000-8000-0000000000aa";
  const CONVERSATION = "00000000-0000-4000-8000-0000000000cc";
  const OTHER_CONVERSATION = "00000000-0000-4000-8000-0000000000dd";
  const CONTACT = "00000000-0000-4000-8000-0000000000c1";
  return {
    ORG,
    CONVERSA: CONVERSATION,
    OUTRA_CONVERSA: OTHER_CONVERSATION,
    CONTATO: CONTACT,
    CONVERSA_ROW: {
      id: CONVERSATION,
      organization_id: ORG,
      contact_id: CONTACT,


      status: "closed",
      tags: [],
      contacts: {
        id: CONTACT,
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

    return new Promise(() => {});
  }
  if (url === `/api/v1/conversations/${CONVERSATION}`) {
    return { data: CONVERSATION_ROW };
  }
  if (url === `/api/v1/conversations/${OTHER_CONVERSATION}`) {
    return { data: { ...CONVERSATION_ROW, id: OTHER_CONVERSATION } };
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


vi.mock("@/components/inbox/CRMSidePanel", () => ({
  CRMSidePanel: ({ conversation }: { conversation: { id: string } | null }) => (
    <div data-testid="painel">{conversation ? conversation.id : "sem-conversa"}</div>
  ),
}));
vi.mock("@/components/inbox/ConversationList", () => ({
  ConversationList: ({ onSelect }: { onSelect: (id: string) => void }) => (
    <>
      <button onClick={() => onSelect(CONVERSATION)}>Abrir cliente</button>
      <button onClick={() => onSelect(OTHER_CONVERSATION)}>Abrir outro cliente</button>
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

function build() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <InboxLayout initialSelectedId={CONVERSATION} />
    </QueryClientProvider>,
  );
}

describe("deep-link for conversation outside the filter", () => {
  beforeEach(() => {
    get.mockClear();
    window.history.replaceState(null, "", "/app/inbox");
  });

  it("ask for the conversation by id WITHOUT waiting for the list to respond", async () => {
    build();
    await waitFor(() =>
      expect(get.mock.calls.map((c) => c[0])).toContain(`/api/v1/conversations/${CONVERSATION}`),
    );
    await waitFor(() =>
      expect(get.mock.calls.some((c) => (c[0] ?? "").startsWith("/api/v1/conversations?"))).toBe(
        true,
      ),
    );
  });

  it("delivers the conversation to the contact panel with the list still live", async () => {
    build();
    await waitFor(() => expect(screen.getByTestId("painel")).toHaveTextContent(CONVERSATION));
  });

  it("generates link per conversation and tracks the browser's return", async () => {
    window.history.replaceState(null, "", "/app/inbox?filter=all");
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const screenLocal = render(
      <QueryClientProvider client={qc}>
        <InboxLayout />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Abrir cliente" }));
    expect(window.location.pathname + window.location.search).toBe(
      `/app/inbox?filter=all&id=${CONVERSATION}`,
    );
    await waitFor(() => expect(screen.getByTestId("painel")).toHaveTextContent(CONVERSATION));

    fireEvent.click(screen.getByRole("button", { name: "Abrir outro cliente" }));
    expect(window.location.pathname + window.location.search).toBe(
      `/app/inbox?filter=all&id=${OTHER_CONVERSATION}`,
    );
    await waitFor(() => expect(screen.getByTestId("painel")).toHaveTextContent(OTHER_CONVERSATION));


    window.history.replaceState(null, "", `/app/inbox?filter=all&id=${CONVERSATION}`);
    screenLocal.rerender(
      <QueryClientProvider client={qc}>
        <InboxLayout />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("painel")).toHaveTextContent(CONVERSATION));

    window.history.replaceState(null, "", "/app/inbox?filter=all");
    screenLocal.rerender(
      <QueryClientProvider client={qc}>
        <InboxLayout />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("painel")).toHaveTextContent("sem-conversa"));
  });
});
