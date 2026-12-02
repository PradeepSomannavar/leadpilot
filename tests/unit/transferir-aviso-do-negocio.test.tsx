import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { previa: preview } = vi.hoisted(() => ({ previa: { valor: null as unknown } }));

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
  usePreviaDaTransferencia: () => preview.valor,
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

function withDeal(takes: boolean, owner: string | null) {
  preview.valor = {
    data: { numero: null, negocio: { leva: takes, dono_user_id: owner } },
    isSuccess: true,
  };
}

beforeEach(() => {
  preview.valor = { data: { numero: null, negocio: null }, isSuccess: true };
});

describe("#4312 — the open deal warning in the Transfer dialog", () => {
  it("⭐ who is NOT the owner: the dialogue informs WHO the business continues with", async () => {
    withDeal(false, "ana-lima-0001");
    openDialog();
    await chooseAna();

    const notice = await screen.findByTestId("aviso-negocio-fica");
    expect(notice).toHaveTextContent("This contact's open deal stays with Ana Lima");
    expect(notice).toHaveTextContent("the conversation goes without it");

    expect(screen.queryByTestId("aviso-negocio-acompanha")).toBeNull();
  });

  it("who is not the owner and the owner is the person themselves: the notice speaks of 'you' (the case of the returned conversation)", async () => {
    withDeal(false, "eu-mesmo-0000");
    openDialog();
    await chooseAna();

    const notice = await screen.findByTestId("aviso-negocio-fica");
    expect(notice).toHaveTextContent("stays with you");
  });

  it("card without person in charge: the warning does not invent 'another attendant' (screenshot of #4530, 2c)", async () => {
    withDeal(false, null);
    openDialog();
    await chooseAna();

    const notice = await screen.findByTestId("aviso-negocio-fica");
    expect(notice).toHaveTextContent("This contact's open deal stays where it is — the conversation goes without it.");
    expect(notice).not.toHaveTextContent("another agent");
    expect(screen.queryByTestId("aviso-negocio-acompanha")).toBeNull();
  });

  it("the owner's path: the dialogue says that the business GOES TOGETHER", async () => {
    withDeal(true, "eu-mesmo-0000");
    openDialog();
    await chooseAna();

    const notice = await screen.findByTestId("aviso-negocio-acompanha");
    expect(notice).toHaveTextContent("This contact's open deal goes along with the conversation.");
    expect(screen.queryByTestId("aviso-negocio-fica")).toBeNull();
  });

  it("contact without open business (or with more than one): no warning — nothing to say", async () => {
    preview.valor = { data: { numero: null, negocio: null }, isSuccess: true };
    openDialog();
    await chooseAna();

    expect(screen.queryByTestId("aviso-negocio-fica")).toBeNull();
    expect(screen.queryByTestId("aviso-negocio-acompanha")).toBeNull();
  });

  it("CONTROL: while the preview LOADS, no business warning", async () => {
    preview.valor = { data: undefined, isSuccess: false };
    openDialog();
    await chooseAna();

    expect(screen.queryByTestId("aviso-negocio-fica")).toBeNull();
    expect(screen.queryByTestId("aviso-negocio-acompanha")).toBeNull();
  });
});
