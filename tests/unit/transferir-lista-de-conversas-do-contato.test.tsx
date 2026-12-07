import { fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { conversas: conversations, abrir: open } = vi.hoisted(() => ({ conversas: { valor: [] as unknown }, abrir: vi.fn() }));

const members = [{ user_id: "ana-lima-0001", role: "agent", full_name: "Ana Lima" }];

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ user: { id: "eu-mesmo-0000" } }),
  useActiveOrgCountry: () => null,
}));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({ data: members, isLoading: false }),
}));
vi.mock("@/hooks/inbox/useTransferConversation", () => ({
  useTransferConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useContinuarPorOutroNumero", () => ({
  useContinueFromAnotherNumber: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/usePreviaDaTransferencia", () => ({
  useTransferPreview: () => ({ data: { numero: null, negocio: null }, isSuccess: true }),
}));
vi.mock("@/hooks/inbox/useConversasDoContato", () => ({
  useContactConversations: () => ({ data: conversations.valor, isSuccess: true }),
}));
vi.mock("@/hooks/channels/useChannelSessions", () => ({
  useChannelSessions: () => ({ data: [] }),
  channelLabel: () => "canal",
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));

window.HTMLElement.prototype.scrollIntoView = vi.fn();
window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
window.HTMLElement.prototype.setPointerCapture = vi.fn();
window.HTMLElement.prototype.releasePointerCapture = vi.fn();

import { ReassignDialog } from "@/components/inbox/ReassignDialog";

function openDialog() {
  const qc = new QueryClient();
  render(
    <QueryClientProvider client={qc}>
      <ReassignDialog
        conversationId="conv-atual"
        open
        onOpenChange={() => {}}
        numero={{
          contactId: "contato-1",
          contactPhone: "+5511900000001",
          channelSessionId: "sessao-x",
          onAbrirConversa: open,
        }}
      />
    </QueryClientProvider>,
  );
}

const CONVERSATIONS = [
  {
    id: "conv-atual",
    channel_session_id: "sessao-x",
    status: "claimed",
    last_message_at: "2026-11-12T10:00:00Z",
    assigned_to_user_name: "Eu Mesmo",
    channel_sessions: { phone_number: "+5511900000001", display_name: "Numero X", provider: "waha" },
  },
  {
    id: "conv-outra",
    channel_session_id: "sessao-y",
    status: "open",
    last_message_at: "2026-11-12T09:00:00Z",
    assigned_to_user_name: null,
    channel_sessions: { phone_number: "+5511900000002", display_name: "Numero Y", provider: "waha" },
  },
];

beforeEach(() => {
  conversations.valor = CONVERSATIONS;
  open.mockClear();
});

describe("#4312 — the list of the contact's conversations in the Transfer dialog", () => {
  it("⭐ lists the other conversation WITH its NUMBER, not the one that is open", async () => {
    openDialog();

    const block = await screen.findByTestId("conversas-do-contato");
    expect(within(block).getByText("+5511900000002")).toBeInTheDocument();

    expect(within(block).queryByText("+5511900000001")).toBeNull();
  });

  it("'Open' takes you to the other number's conversation", async () => {
    openDialog();

    const item = await screen.findByTestId("conversa-do-contato-conv-outra");
    const button = within(item).getByRole("button", { name: /Open/ });
    fireEvent.click(button);

    expect(open).toHaveBeenCalledWith("conv-outra");
  });

  it("CONTROL: without further conversation, the dialog says this instead of showing empty list", async () => {
    conversations.valor = [CONVERSATIONS[0]];
    openDialog();

    expect(await screen.findByTestId("conversas-do-contato-vazio")).toHaveTextContent(
      "This contact has no other conversation.",
    );
  });
});
