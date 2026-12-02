import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type * as ReactNS from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { ORG, CONV_A: CONV, CONV_B, DRAFT, linha: row } = vi.hoisted(() => {
  const ORG = "00000000-0000-4000-8000-0000000004aa";
  const CONV = "00000000-0000-4000-8000-0000000004a1";
  const CONV_B = "00000000-0000-4000-8000-0000000004b1";
  const DRAFT = "00000000-0000-4000-8000-0000000004d1";
  const row = (id: string) => ({
    id,
    organization_id: ORG,
    contact_id: `${id.slice(0, -2)}c1`,
    status: "open",
    tags: [],
    contacts: { id: `${id.slice(0, -2)}c1`, display_name: id, name: null, phone_number: "+5511900000000", tags: [] },
  });
  return { ORG, CONV_A: CONV, CONV_B, DRAFT, linha: row };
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
vi.mock("@/components/inbox/ChatThread", () => ({ ChatThread: () => null }));
vi.mock("@/components/inbox/Composer", async () => {
  const { useState } = await vi.importActual<typeof ReactNS>("react");
  function Composer({
    conversationId,
    initialDraft = "",
    rascunho: draft = null,
  }: {
    conversationId: string;
    initialDraft?: string;
    rascunho?: unknown;
  }) {
    const [text] = useState(initialDraft);
    return (
      <div data-testid="composer" data-conversa={conversationId} data-faixa={draft ? "sim" : "nao"}>
        {text}
      </div>
    );
  }
  return { Composer };
});
vi.mock("@/components/inbox/ConversationHeader", () => ({ ConversationHeader: () => null }));
vi.mock("@/components/inbox/RetentionNotice", () => ({ RetentionNotice: () => null }));
vi.mock("@/components/inbox/InboxKeyboardShortcuts", () => ({ InboxKeyboardShortcuts: () => null }));
vi.mock("@/components/inbox/ShortcutsHelpDialog", () => ({ ShortcutsHelpDialog: () => null }));
vi.mock("@/components/inbox/JanelaFechadaAviso", () => ({ JanelaFechadaAviso: () => null }));

import { InboxLayout } from "@/components/inbox/InboxLayout";
import type { AvisoDeRascunho } from "@/lib/inbox/rascunho-sugerido";

const TEXT = "Oi Maria, seu boleto venceu hoje.";
const draft: AvisoDeRascunho = {
  conversationId: CONV,
  leitura: { estado: "sugerido", draftId: DRAFT, conversationId: CONV, texto: TEXT, origem: "erp" },
};

describe("Suggested draft when switching conversations", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", `/app/inbox?id=${CONV}&rascunho=${DRAFT}`);
  });

  it("A opens with the text and banner; when going to B the field is empty, without a banner, and the ?draft= leaves the URL", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <InboxLayout initialSelectedId={CONV} rascunho={draft} />
      </QueryClientProvider>,
    );



    await waitFor(() => expect(screen.getByTestId("composer")).toHaveAttribute("data-conversa", CONV));
    expect(screen.getByTestId("composer")).toHaveTextContent(TEXT);
    expect(screen.getByTestId("composer")).toHaveAttribute("data-faixa", "sim");

    fireEvent.click(screen.getByRole("button", { name: "Abrir B" }));
    await waitFor(() => expect(screen.getByTestId("composer")).toHaveAttribute("data-conversa", CONV_B));
    expect(screen.getByTestId("composer")).toBeEmptyDOMElement();
    expect(screen.getByTestId("composer")).not.toHaveTextContent(TEXT);
    expect(screen.getByTestId("composer")).toHaveAttribute("data-faixa", "nao");
    expect(window.location.search).toBe(`?id=${CONV_B}`);



    fireEvent.click(screen.getByRole("button", { name: "Abrir A" }));
    await waitFor(() => expect(screen.getByTestId("composer")).toHaveAttribute("data-conversa", CONV));
    expect(screen.getByTestId("composer")).not.toHaveTextContent(TEXT);
    expect(screen.getByTestId("composer")).toHaveAttribute("data-faixa", "nao");
  });
});
