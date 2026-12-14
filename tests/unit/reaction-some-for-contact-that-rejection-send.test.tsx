import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { Message } from "@/lib/types/messaging";

vi.mock("@/hooks/inbox/useMessagesRealtime", () => ({
  useMessagesRealtime: () => ({
    data: { pages: [{ data: [message] }] },
    isLoading: false, isError: false, hasNextPage: false, isFetchingNextPage: false,
    fetchNextPage: vi.fn(), refetch: vi.fn(),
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

const message = {
  id: "m-1", organization_id: "o1", conversation_id: "c-1", channel_session_id: "s1",
  contact_id: "ct1", external_id: "false_5511@c.us_ABC", type: "text", direction: "inbound",
  status: "delivered", body: "Oi", sent_via: "external_device", sent_by_user_id: null,
  sent_at: "2026-11-10T12:00:00.000Z", created_at: "2026-11-10T12:00:00.000Z",
  metadata: {}, revoked_at: null, reply_to_message_id: null,
} as unknown as Message;

function open(contactRefusalSend: boolean) {
  const qc = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  render(<ChatThread conversationId="c-1" provider="waha" onResponder={() => undefined} contatoRecusaEnvio={contactRefusalSend} />, { wrapper });
}

describe("reaction on the wire x contact that refuses shipping", () => {
  it.each([
    [false, 5],
    [true, 0],
  ])("contactRefusalShip=%s shows %i emojis in the menu", async (refusal, howMany) => {
    Element.prototype.scrollIntoView = vi.fn();
    const user = userEvent.setup();
    open(refusal);
    await user.click(screen.getByRole("button", { name: "Message options" }));
    expect(screen.queryAllByRole("menuitem", { name: /^React with / })).toHaveLength(howMany);

    expect(screen.getByRole("menuitem", { name: /Reply/ })).toBeInTheDocument();
  });
});
