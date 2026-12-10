import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "@/lib/types/messaging";

const state = vi.hoisted(() => ({

  paginas: [] as { data: unknown[] }[],

  proximas: [] as unknown[][],
  fetchNextPage: vi.fn(),
  forcarRender: null as null | (() => void),
}));

const notice = vi.hoisted(() => ({ info: vi.fn(), success: vi.fn(), error: vi.fn() }));

vi.mock("sonner", () => ({ toast: notice }));

vi.mock("@/hooks/inbox/useMessagesRealtime", async () => {
  const { useState } = await import("react");
  return {
    useMessagesRealtime: () => {
      const [, fork] = useState(0);
      state.forcarRender = () => fork((n) => n + 1);
      return {
        data: { pages: state.paginas },
        isLoading: false,
        isError: false,
        hasNextPage: state.proximas.length > 0,
        isFetchingNextPage: false,
        fetchNextPage: async () => {
          state.fetchNextPage();
          const old = state.proximas.shift();
          if (old) state.paginas = [...state.paginas, { data: old }];


          state.forcarRender?.();
          return { hasNextPage: state.proximas.length > 0 };
        },
        refetch: vi.fn(),
      };
    },
  };
});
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


function clickInCitation() {
  fireEvent.click(screen.getByRole("button", { name: "Go to the quoted message" }));
}


function alvosOfScroll(): (string | null)[] {
  return (rolar.mock.contexts as Element[]).map((el) => el.getAttribute("data-message-id"));
}

describe("Inbox: clicking on the mentioned message takes you to the original", () => {
  beforeEach(() => {
    qc = new QueryClient();
    rolar.mockClear();
    notice.info.mockClear();
    state.fetchNextPage.mockClear();
    state.paginas = [];
    state.proximas = [];
    Element.prototype.scrollIntoView = rolar;
  });
  afterEach(() => {
    Element.prototype.scrollIntoView = original;
  });

  it("with the original loaded, scroll to it and turn on the highlight", async () => {
    const citedOriginal = msg("m-1", "O orçamento é o B, com frete incluso");
    state.paginas = [
      {
        data: [
          citedOriginal,

          msg("m-2", "Fechado, vou emitir o B", {
            direction: "outbound",
            sent_via: "user",
            sent_by_user_id: "u-1",
            reply_to_message_id: "m-1",
            sent_at: "2026-09-24T12:05:00.000Z",
          }),
        ],
      },
    ];

    const { container } = render(<ChatThread conversationId="c-1" />, { wrapper });

    clickInCitation();

    await waitFor(() => expect(alvosOfScroll()).toContain("m-1"));

    const target = container.querySelector('[data-message-id="m-1"]');
    expect(target).not.toBeNull();
    expect(rolar.mock.contexts).toContain(target);
    expect(target?.getAttribute("data-destacada")).toBe("true");

    expect(container.querySelector('[data-message-id="m-2"]')?.getAttribute("data-destacada")).toBeNull();

    expect(state.fetchNextPage).not.toHaveBeenCalled();
  });

  it("with the original off the page, load the history to it and scroll", async () => {
    const oldLocal = msg("m-velha", "Segue a lista de documentos", {
      sent_at: "2026-09-20T12:00:00.000Z",
    });
    state.paginas = [
      {
        data: [
          msg("m-nova", "Recebi, obrigado", {
            reply_to_message_id: "m-velha",
            sent_at: "2026-09-24T12:00:00.000Z",
          }),
        ],
      },
    ];
    state.proximas = [[oldLocal]];

    const { container } = render(<ChatThread conversationId="c-1" />, { wrapper });



    expect(screen.getByRole("button", { name: "Go to the quoted message" })).toBeInTheDocument();
    expect(screen.getByText("Tap to load the original")).toBeInTheDocument();

    clickInCitation();

    await waitFor(() => expect(alvosOfScroll()).toContain("m-velha"));
    expect(state.fetchNextPage).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-message-id="m-velha"]')).not.toBeNull();
    expect(
      container.querySelector('[data-message-id="m-velha"]')?.getAttribute("data-destacada"),
    ).toBe("true");

    expect(screen.queryByText("Tap to load the original")).toBeNull();
  });

  it("with the original erased (line still exists), the click reaches and does not break", async () => {
    state.paginas = [
      {
        data: [
          msg("m-apagada", "texto que não volta mais", {
            revoked_at: "2026-09-24T12:06:00.000Z",
            sent_at: "2026-09-24T12:00:00.000Z",
          }),
          msg("m-resposta", "qual era mesmo?", {
            reply_to_message_id: "m-apagada",
            sent_at: "2026-09-24T12:05:00.000Z",
          }),
        ],
      },
    ];

    const { container } = render(<ChatThread conversationId="c-1" />, { wrapper });


    expect(screen.getByText("This message was deleted")).toBeInTheDocument();

    clickInCitation();

    await waitFor(() => expect(alvosOfScroll()).toContain("m-apagada"));
    expect(container.querySelector('[data-message-id="m-apagada"]')).not.toBeNull();
    expect(notice.info).not.toHaveBeenCalled();
  });

  it("with the original non-existent, warn instead of doing nothing", async () => {
    state.paginas = [
      {
        data: [
          msg("m-orfa", "respondendo a algo que sumiu", { reply_to_message_id: "m-fantasma" }),
        ],
      },
    ];
    state.proximas = [];

    render(<ChatThread conversationId="c-1" />, { wrapper });

    clickInCitation();

    await waitFor(() =>
      expect(notice.info).toHaveBeenCalledWith("The original message is no longer in the conversation."),
    );

    expect(alvosOfScroll()).not.toContain("m-fantasma");
    expect(state.fetchNextPage).not.toHaveBeenCalled();
  });
});
