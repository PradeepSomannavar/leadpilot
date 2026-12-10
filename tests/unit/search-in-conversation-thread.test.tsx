import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "@/lib/types/messaging";

const state = vi.hoisted(() => ({ mensagens: [] as unknown[] }));
const get = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api/client", () => ({ apiClient: { get } }));
vi.mock("@/hooks/inbox/useMessagesRealtime", () => ({
  useMessagesRealtime: () => ({
    data: { pages: [{ data: state.mensagens }] },
    isLoading: false,
    isError: false,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
  }),
}));
vi.mock("@/hooks/inbox/useConversationNotes", () => ({ useConversationNotes: () => [] }));
vi.mock("@/hooks/inbox/useConversationHandoffs", () => ({ useConversationHandoffs: () => [] }));
vi.mock("@/hooks/inbox/useClaimConversation", () => ({
  useClaimConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useDeleteNote", () => ({ useDeleteNote: () => ({ mutate: vi.fn() }) }));
vi.mock("@/hooks/ai/useDebugToggle", () => ({ useDebugToggle: () => ({ enabled: false }) }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({ role: "agent" }),
  useUser: () => ({ id: "u-1" }),
}));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useDateLocale: () => undefined }));
vi.mock("@/components/inbox/NoteCard", () => ({ NoteCard: () => null }));
vi.mock("@/components/inbox/HandoffCard", () => ({ ConversationHandoffCard: () => null }));

import { ChatThread } from "@/components/inbox/ChatThread";

function msg(id: string, body: string, over: Partial<Message> = {}): Message {
  return {
    id,
    organization_id: "o1",
    conversation_id: "c-1",
    channel_session_id: "s1",
    contact_id: "ct1",
    external_id: null,
    type: "text",
    direction: "inbound",
    status: "delivered",
    ack: null,
    error_code: null,
    error_message: null,
    body,
    media_url: null,
    media_mime: null,
    media_size_bytes: null,
    media_storage_path: null,
    sent_via: null,
    sent_by_user_id: null,
    sent_at: "2026-09-24T12:00:00.000Z",
    delivered_at: null,
    read_at: null,
    metadata: null,
    edited_at: null,
    revoked_at: null,
    reply_to_message_id: null,
    created_at: "2026-09-24T12:00:00.000Z",
    ...over,
  } as Message;
}

let qc: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={qc}>{children}</QueryClientProvider>
);
const rolar = vi.fn();
const original = Element.prototype.scrollIntoView;


function marked(container: HTMLElement): string[] {
  return [...container.querySelectorAll('[data-search-match="true"]')].map(
    (el) => el.querySelector('[data-testid="message-bubble"]')?.textContent ?? "",
  );
}

describe("ChatThread: search through loaded messages", () => {
  beforeEach(() => {
    qc = new QueryClient();
    rolar.mockClear();
    get.mockClear();
    Element.prototype.scrollIntoView = rolar;
    state.mensagens = [
      msg("m-1", "Qual o valor do BOLETO?"),
      msg("m-2", "Bom dia"),
      msg("m-3", "segue o boleto", { direction: "outbound" }),
      msg("m-4", "boleto apagado", { revoked_at: "2026-09-24T12:05:00.000Z" }),
      msg("m-5", "boleto oculto", { metadata: { crm_hidden_at: "2026-09-24T12:06:00.000Z" } }),
    ];
  });
  afterEach(() => {
    Element.prototype.scrollIntoView = original;
  });

  it("Marks only the visible bubbles that contain the term, without capitalization", () => {
    const { container } = render(<ChatThread conversationId="c-1" searchTerm="  Boleto " />, {
      wrapper,
    });
    const achadas = marked(container);
    expect(achadas).toHaveLength(2);
    expect(achadas[0]).toContain("Qual o valor do BOLETO?");
    expect(achadas[1]).toContain("segue o boleto");
    expect(screen.getByRole("status")).toHaveTextContent("Results in loaded messages: 2");

    const bubble = container.querySelector('[data-search-match="true"] [data-testid="message-bubble"]');
    expect(bubble?.className).toContain("ring-2");

    expect(get).not.toHaveBeenCalled();
  });

  it("brings the first occurrence into the field of vision", () => {
    render(<ChatThread conversationId="c-1" searchTerm="boleto" />, { wrapper });
    const alvos = rolar.mock.contexts as Element[];
    expect(alvos.some((el) => el.getAttribute("data-search-match") === "true")).toBe(true);
  });

  it("term without occurrence says zero; no end, nothing is marked and there is no counter", () => {
    const { container, rerender } = render(
      <ChatThread conversationId="c-1" searchTerm="pix" />,
      { wrapper },
    );
    expect(marked(container)).toEqual([]);
    expect(screen.getByRole("status")).toHaveTextContent(": 0");

    rerender(<ChatThread conversationId="c-1" searchTerm="   " />);
    expect(marked(container)).toEqual([]);
    expect(screen.queryByRole("status")).toBeNull();
    expect(container.querySelectorAll('[data-testid="message-bubble"]').length).toBeGreaterThan(0);
  });

  it("find the message with an accent by typing WITHOUT an accent — and with an accent too (#4411)", () => {
    state.mensagens = [
      msg("m-1", "Pode mandar o orçamento?"),
      msg("m-2", "Orçamento enviado, chefe"),
      msg("m-3", "boleto em anexo"),
    ];



    const { container: withoutAccent } = render(
      <ChatThread conversationId="c-1" searchTerm="orcamento" />,
      { wrapper },
    );
    const achadasWithoutAccent = marked(withoutAccent);
    expect(achadasWithoutAccent).toHaveLength(2);
    expect(achadasWithoutAccent[0]).toContain("Pode mandar o orçamento?");



    const { container: withAccent } = render(
      <ChatThread conversationId="c-1" searchTerm="orçamento" />,
      { wrapper },
    );
    expect(marked(withAccent)).toEqual(achadasWithoutAccent);
  });
});
