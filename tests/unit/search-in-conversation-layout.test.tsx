import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { RefObject } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { ORG, CONV_A: CONV, CONV_B, linha: row } = vi.hoisted(() => {
  const ORG = "00000000-0000-4000-8000-0000000005aa";
  const CONV = "00000000-0000-4000-8000-0000000005a1";
  const CONV_B = "00000000-0000-4000-8000-0000000005b1";
  const row = (id: string) => ({
    id,
    organization_id: ORG,
    contact_id: `${id.slice(0, -2)}c1`,
    status: "open",
    tags: [],
    contacts: { id: `${id.slice(0, -2)}c1`, display_name: id, name: null, phone_number: "+5511900000000", tags: [] },
  });
  return { ORG, CONV_A: CONV, CONV_B, linha: row };
});

const get = vi.fn(async (bruta?: string): Promise<unknown> => {
  const url = bruta ?? "";
  if (url.startsWith("/api/v1/conversations?")) return new Promise(() => {});
  if (url === `/api/v1/conversations/${CONV}`) return { data: row(CONV) };
  if (url === `/api/v1/conversations/${CONV_B}`) return { data: row(CONV_B) };
  if (url === "/api/v1/ai/automatico-ativo") return { data: { ativo: false } };
  return { data: [] };
});

vi.mock("@/lib/api/client", () => ({ apiClient: { get: (url: string) => get(url) } }));
const LIST = { data: { pages: [{ data: [row(CONV), row(CONV_B)] }] }, realtimeStatus: "ok" };
vi.mock("@/hooks/inbox/useConversationsRealtime", () => ({ useConversationsRealtime: () => LIST }));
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
vi.mock("@/components/inbox/CRMSidePanel", () => ({ CRMSidePanel: () => null }));
vi.mock("@/components/inbox/ConversationList", () => ({
  ConversationList: ({ onSelect }: { onSelect: (id: string) => void }) => (
    <>
      <button onClick={() => onSelect(CONV)}>Abrir A</button>
      <button onClick={() => onSelect(CONV_B)}>Abrir B</button>
    </>
  ),
}));
vi.mock("@/components/inbox/InboxFilters", () => ({ InboxFilters: () => null }));
vi.mock("@/components/inbox/ChatThread", () => ({
  ChatThread: ({ conversationId, searchTerm = "" }: { conversationId: string; searchTerm?: string }) => (
    <div data-testid="fio" data-conversa={conversationId} data-termo={searchTerm} />
  ),
}));
vi.mock("@/components/inbox/Composer", () => ({ Composer: () => null }));
vi.mock("@/components/inbox/ConversationHeader", () => ({
  ConversationHeader: ({
    onBuscar: onSearch,
    buscaAberta: searchOpen,
    botaoBuscaRef: buttonSearchRef,
  }: {
    onBuscar?: () => void;
    buscaAberta?: boolean;
    botaoBuscaRef?: RefObject<HTMLButtonElement | null>;
  }) => (
    <button ref={buttonSearchRef} onClick={onSearch} aria-expanded={searchOpen}>
      Search this conversation
    </button>
  ),
}));
vi.mock("@/components/inbox/RetentionNotice", () => ({ RetentionNotice: () => null }));
vi.mock("@/components/inbox/InboxKeyboardShortcuts", () => ({ InboxKeyboardShortcuts: () => null }));
vi.mock("@/components/inbox/ShortcutsHelpDialog", () => ({ ShortcutsHelpDialog: () => null }));
vi.mock("@/components/inbox/ClosedWindowNotice", () => ({ ClosedWindowNotice: () => null }));

import { InboxLayout } from "@/components/inbox/InboxLayout";

const FIELD = "Search loaded messages";

function build() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = () => (
    <QueryClientProvider client={qc}>
      <InboxLayout initialSelectedId={CONV} />
    </QueryClientProvider>
  );
  const r = render(tree());


  return { renderDeNovo: () => r.rerender(tree()) };
}

async function openSearch() {
  const buttonLocal = await screen.findByRole("button", { name: "Search this conversation" });
  fireEvent.click(buttonLocal);
  return { botao: buttonLocal, campo: screen.getByRole("searchbox", { name: FIELD }) };
}

describe("search within the conversation: the field", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", `/app/inbox?id=${CONV}`);
  });

  it("opens with label and focus, the term reaches the thread, and Esc closes, returning focus to the button", async () => {
    build();
    expect(screen.queryByRole("searchbox")).toBeNull();

    const { botao: buttonLocal, campo: field } = await openSearch();
    expect(buttonLocal).toHaveAttribute("aria-expanded", "true");
    expect(field).toHaveFocus();

    fireEvent.change(field, { target: { value: "boleto" } });
    expect(screen.getByTestId("fio")).toHaveAttribute("data-termo", "boleto");

    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.getByTestId("fio")).toHaveAttribute("data-termo", "");
    expect(buttonLocal).toHaveAttribute("aria-expanded", "false");
    expect(buttonLocal).toHaveFocus();
  });

  it("the close button clears the term; reopen starts empty", async () => {
    build();
    const { campo: field } = await openSearch();
    fireEvent.change(field, { target: { value: "pix" } });
    fireEvent.click(screen.getByRole("button", { name: "Close search" }));
    expect(screen.getByTestId("fio")).toHaveAttribute("data-termo", "");

    const { campo: denovo } = await openSearch();
    expect(denovo).toHaveValue("");
  });

  it("switching conversations by clicking closes the search", async () => {
    build();
    const { campo: field } = await openSearch();
    fireEvent.change(field, { target: { value: "boleto" } });

    fireEvent.click(screen.getByRole("button", { name: "Abrir B" }));
    await waitFor(() => expect(screen.getByTestId("fio")).toHaveAttribute("data-conversa", CONV_B));
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.getByTestId("fio")).toHaveAttribute("data-termo", "");
  });

  it("switching conversations by going back to the browser also closes the search", async () => {
    const { renderDeNovo: renderOfNew } = build();
    fireEvent.click(await screen.findByRole("button", { name: "Abrir B" }));
    await waitFor(() => expect(screen.getByTestId("fio")).toHaveAttribute("data-conversa", CONV_B));
    const { campo: field } = await openSearch();
    fireEvent.change(field, { target: { value: "boleto" } });

    act(() => {
      window.history.replaceState(null, "", `/app/inbox?id=${CONV}`);
      renderOfNew();
    });
    await waitFor(() => expect(screen.getByTestId("fio")).toHaveAttribute("data-conversa", CONV));
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.getByTestId("fio")).toHaveAttribute("data-termo", "");
  });
});
