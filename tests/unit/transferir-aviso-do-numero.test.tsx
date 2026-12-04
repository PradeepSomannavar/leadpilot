import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { numeroDaTransferencia: numberOfTransfer } = vi.hoisted(() => ({
  numeroDaTransferencia: { valor: null as unknown },
}));

const members = [
  { user_id: "ana-lima-0001", role: "agent", full_name: "Ana Lima" },
  { user_id: "eu-mesmo-0000", role: "agent", full_name: "Eu Mesmo" },
];

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ user: { id: "eu-mesmo-0000" } }),
  usePaisDaOrgAtiva: () => null,
}));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({ data: members, isLoading: false }),
}));
vi.mock("@/hooks/inbox/useTransferConversation", () => ({
  useTransferConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useContinuarPorOutroNumero", () => ({
  useContinuarPorOutroNumero: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/usePreviaDaTransferencia", () => ({
  usePreviaDaTransferencia: () => numberOfTransfer.valor,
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
      <ReassignDialog conversationId="conv-1" open onOpenChange={() => {}} />
    </QueryClientProvider>,
  );
}


async function chooseAna() {
  const trigger = document.getElementById("reassign-target");
  expect(trigger).not.toBeNull();
  fireEvent.click(trigger as HTMLElement);
  const list = await screen.findByRole("listbox");
  const option = Array.from(list.querySelectorAll("[role='option']")).find((o) =>
    (o.textContent ?? "").includes("Ana Lima"),
  );
  expect(option).toBeTruthy();
  fireEvent.click(option as HTMLElement);
}

beforeEach(() => {
  numberOfTransfer.valor = { data: { numero: null, negocio: null }, isSuccess: true };
});

describe("#3732 — number warning in the Transfer dialog", () => {
  it("⭐ destination without connected number: the dialogue warns that the conversation remains where it is", async () => {
    openDialog();
    await chooseAna();

    const notice = await screen.findByTestId("aviso-numero-atual-da-transferencia");
    expect(notice).toHaveTextContent("The conversation continues on its current number:");

    expect(screen.queryByTestId("aviso-numero-da-transferencia")).toBeNull();
  });

  it("CONTROL: with the number at the destination, the warning is for the exchange (and the other one does not appear)", async () => {
    numberOfTransfer.valor = {
      data: {
        numero: { channel_session_id: "sessao-b", display_name: "Vendas B", phone_number: "+551****7777" },
        negocio: null,
      },
      isSuccess: true,
    };
    openDialog();
    await chooseAna();

    const notice = await screen.findByTestId("aviso-numero-da-transferencia");
    expect(notice).toHaveTextContent("Ana Lima");
    expect(screen.queryByTestId("aviso-numero-atual-da-transferencia")).toBeNull();
  });

  it("CONTROL: while the preview LOADS there is no warning (the `null` of 'I don't know yet' is not an answer)", async () => {
    numberOfTransfer.valor = { data: undefined, isSuccess: false };
    openDialog();
    await chooseAna();

    expect(screen.queryByTestId("aviso-numero-atual-da-transferencia")).toBeNull();
    expect(screen.queryByTestId("aviso-numero-da-transferencia")).toBeNull();
  });
});
