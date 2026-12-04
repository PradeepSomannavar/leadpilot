import * as React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mutate = vi.fn();
const list: { sessoes: unknown[] } = { sessoes: [] };

vi.mock("@/hooks/channels/useChannelSessions", () => ({
  useChannelSessions: () => ({ data: list.sessoes, isLoading: false, isError: false }),
  channelLabel: (c: { display_name: string | null; phone_number: string | null }) =>
    c.display_name || c.phone_number || "?",
}));
vi.mock("@/hooks/inbox/useContinuarPorOutroNumero", () => ({
  useContinuarPorOutroNumero: () => ({ mutate, isPending: false }),
}));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({ data: [], isLoading: false }),
}));
vi.mock("@/hooks/inbox/usePreviaDaTransferencia", () => ({
  usePreviaDaTransferencia: () => ({ data: undefined, isSuccess: false }),
}));
vi.mock("@/hooks/inbox/useConversasDoContato", () => ({
  useConversasDoContato: () => ({ data: undefined, isSuccess: false }),
}));
vi.mock("@/hooks/inbox/useTransferConversation", () => ({
  useTransferConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useAuth: () => ({ user: { id: "eu" } }) }));

vi.mock("@/components/ui/select", () => {
  const Ctx = React.createContext<(v: string) => void>(() => {});
  return {
    Select: ({ onValueChange, children }: { onValueChange: (v: string) => void; children: React.ReactNode }) => (
      <Ctx.Provider value={onValueChange}>{children}</Ctx.Provider>
    ),
    SelectTrigger: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    SelectValue: () => null,
    SelectContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    SelectItem: ({ value, disabled, children }: { value: string; disabled?: boolean; children: React.ReactNode }) => {
      const choose = React.useContext(Ctx);
      return (
        <button type="button" role="option" aria-selected={false} disabled={disabled} onClick={() => choose(value)}>
          {children}
        </button>
      );
    },
  };
});

import { DEFAULT_CHANNEL_PROVIDER } from "@/lib/channels/capabilities";

import { NumeroForaDoAr } from "./NumeroForaDoAr";

const session = (id: string, status: string, phone: string | null = `5571${id}`) => ({
  id,
  provider: DEFAULT_CHANNEL_PROVIDER,
  status,
  phone_number: phone,
  display_name: `Número ${id}`,
});

function mount(contactPhone: string | null = "5571988887777") {
  const onOpenConversation = vi.fn();
  render(
    <NumeroForaDoAr
      conversationId="conv-a"
      channelSessionId="a"
      contactId="contato-1"
      contactPhone={contactPhone}
      onAbrirConversa={onOpenConversation}
    />,
  );
  return onOpenConversation;
}

describe("NumeroForaDoAr — reply using another number", () => {
  beforeEach(() => {
    mutate.mockReset();
    list.sessoes = [session("a", "FAILED"), session("b", "WORKING"), session("c", "STOPPED")];
  });

  it("With the number disconnected, opens transfer on the number tab and continues through the chosen number", async () => {
    const onOpenConversationLocal = mount();
    await userEvent.click(screen.getByRole("button", { name: "Reply on another number" }));

    expect(screen.getByRole("option", { name: /Número c/ })).toBeDisabled();
    await userEvent.click(screen.getByRole("option", { name: /Número b/ }));
    await userEvent.click(screen.getByTestId("btn-continuar-pelo-numero"));

    expect(mutate).toHaveBeenCalledWith(
      { contact_id: "contato-1", channel_session_id: "b" },
      expect.anything(),
    );
    mutate.mock.calls[0]![1].onSuccess("conv-b");
    expect(onOpenConversationLocal).toHaveBeenCalledWith("conv-b");
  });

  it("Stays quiet when the conversation number is connected", () => {
    list.sessoes = [session("a", "WORKING"), session("b", "WORKING")];
    mount();
    expect(screen.queryByTestId("numero-fora-do-ar")).toBeNull();
  });

  it("A contact without a phone gets an explanation and cannot continue", async () => {
    mount(null);
    await userEvent.click(screen.getByRole("button", { name: "Reply on another number" }));
    await userEvent.click(screen.getByRole("option", { name: /Número b/ }));
    expect(screen.getByTestId("btn-continuar-pelo-numero")).toBeDisabled();
    expect(screen.getByText(/This contact has no saved phone number, so you can't reach them on another number\./)).toBeInTheDocument();
  });
});
