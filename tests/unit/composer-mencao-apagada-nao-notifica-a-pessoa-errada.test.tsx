import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { membros: members } = vi.hoisted(() => ({
  membros: [


    { user_id: "ana-lima-0001", role: "agent", full_name: "Ana Lima" },
    { user_id: "ana-lima-0002", role: "agent", full_name: "Ana Lima" },
    { user_id: "so-ana-0003", role: "agent", full_name: "Ana" },
    { user_id: "outra-ana-0004", role: "agent", full_name: "Ana" },

    { user_id: "carlos-0003", role: "agent", full_name: "Carlos Dias" },
  ],
}));

const sendMock = vi.fn();
const createNoteMock = vi.fn();
const uploadMock = vi.fn();

vi.mock("@/hooks/inbox/useSendMessage", () => ({ useSendMessage: () => ({ mutate: sendMock, isPending: false }) }));
vi.mock("@/hooks/inbox/useCreateNote", () => ({ useCreateNote: () => ({ mutate: createNoteMock, isPending: false }) }));
vi.mock("@/hooks/inbox/useUploadMedia", () => ({
  useUploadMedia: () => ({ mutateAsync: uploadMock, isPending: false }),
}));
vi.mock("@/hooks/inbox/useMessageTemplates", () => ({

  useGruposDeRespostas: () => ({ data: [] }),
  useMessageTemplates: () => ({ data: [], isLoading: false }) }));
vi.mock("@/hooks/inbox/useDraftReply", () => ({
  useDraftReply: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({ data: members, isLoading: false }),
}));

import { Composer } from "@/components/inbox/Composer";
import { idsDeMencaoEstrutural } from "@/lib/notifications/mentions";

function openModoNote() {
  const qc = new QueryClient();
  render(
    <QueryClientProvider client={qc}>
      <Composer conversationId="conv-1" />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: /Internal note/i }));
  return screen.getByLabelText(/Message/i);
}

async function type(text: string) {
  const field = screen.getByLabelText(/Message/i);
  fireEvent.change(field, { target: { value: text } });
  return field;
}

async function chooseInList(index: number) {
  const list = await screen.findByRole("listbox", { name: /Agents to mention/i });


  fireEvent.click(within(list).getAllByRole("option", { name: /ana lima/i })[index]!);
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

async function sendNote() {
  fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));
  await waitFor(() => expect(createNoteMock).toHaveBeenCalled());
  return createNoteMock.mock.calls[0]![0] as { conversation_id: string; body: string };
}

describe("deleted mention does not notify the wrong person", () => {
  beforeEach(() => {
    sendMock.mockClear();
    createNoteMock.mockClear();
    uploadMock.mockClear();
  });

  it("⭐ choose the 1st Ana, delete, choose the 2nd: the token that comes out is the 2nd", async () => {
    openModoNote();
    await type("fala com @an");
    await chooseInList(0);
    expect(screen.getByLabelText(/Message/i)).toHaveValue("fala com @Ana Lima ");


    await type("fala com ");
    await type("fala com @an");
    await chooseInList(1);

    await type("fala com @Ana Lima sobre o orçamento");
    const sent = await sendNote();

    expect(sent.conversation_id).toBe("conv-1");
    expect(sent.body, "a escolha APAGADA roubou a menção: o sino chamaria a pessoa errada").toBe(
      "fala com @[Ana Lima](mencao:ana-lima-0002) sobre o orçamento",
    );
    expect(sent.body).not.toContain("ana-lima-0001");
    expect(sendMock, "nota interna não sai para o cliente").not.toHaveBeenCalled();
  });

  it("control: choosing the 1st and NOT deleting records the id of the 1st", async () => {


    openModoNote();
    await type("fala com @an");
    await chooseInList(0);

    await type("fala com @Ana Lima sobre o orçamento");
    const sent = await sendNote();

    expect(sent.body).toBe("fala com @[Ana Lima](mencao:ana-lima-0001) sobre o orçamento");
    expect(sent.body).not.toContain("ana-lima-0002");
  });

  it("deleting Ana and then choosing her again does not let the old choice steal the name contained in Ana Lima", async () => {
    openModoNote();
    await type("fala com @an");
    const list = await screen.findByRole("listbox", { name: /Agents to mention/i });
    fireEvent.click(within(list).getAllByRole("option", { name: /^Ana$/i })[0]!);
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    await type("fala com @Ana e @an");
    await chooseInList(0);
    await type("fala com @Ana Lima");
    await type("fala com @Ana Lima e @an");
    const otherList = await screen.findByRole("listbox", { name: /Agents to mention/i });
    fireEvent.click(within(otherList).getAllByRole("option", { name: /^Ana$/i })[1]!);
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const sent = await sendNote();
    expect(sent.body).toBe("fala com @[Ana Lima](mencao:ana-lima-0001) e @[Ana](mencao:outra-ana-0004)");
    expect(sent.body).not.toContain("mencao:so-ana-0003");
  });

  it("two legitimate mentions in the text: two tokens, one from each Ana (pruning does not destroy a living choice)", async () => {
    openModoNote();
    await type("fala com @an");
    await chooseInList(0);
    await type("fala com @Ana Lima e @an");
    await chooseInList(1);

    await type("fala com @Ana Lima e @Ana Lima sobre o orçamento");
    const sent = await sendNote();

    expect(sent.body).toBe(
      "fala com @[Ana Lima](mencao:ana-lima-0001) e @[Ana Lima](mencao:ana-lima-0002) sobre o orçamento",
    );
  });

  it("⭐ delete the FIRST of two homonymous mentions: the list keeps the SECOND, and it is she who receives", async () => {
    openModoNote();
    await type("fala com @an");
    await chooseInList(0);
    await type("fala com @Ana Lima e @an");
    await chooseInList(1);


    await type("fala com e @Ana Lima sobre o orçamento");
    const sent = await sendNote();

    expect(idsDeMencaoEstrutural(sent.body), "o aviso foi para quem foi APAGADO").toEqual([
      "ana-lima-0002",
    ]);
    expect(sent.body).not.toContain("ana-lima-0001");
  });

  it("delete the only mention: the new recording does not carry any token (no one is notified)", async () => {
    openModoNote();
    await type("fala com @an");
    await chooseInList(0);
    await type("fala com ");

    const sent = await sendNote();

    expect(sent.body).toBe("fala com");
    expect(idsDeMencaoEstrutural(sent.body)).toEqual([]);
    expect(sent.body).not.toContain("mencao:");
  });

  it("two different people, one deleted: the list only contains the one left in the text", async () => {
    openModoNote();
    await type("fala com @an");
    await chooseInList(0);
    await type("fala com @Ana Lima e @ca");
    const list = await screen.findByRole("listbox", { name: /Agents to mention/i });
    fireEvent.click(within(list).getAllByRole("option", { name: /carlos/i })[0]!);
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));


    const sentBody = "fala com @Carlos Dias sobre o orçamento";
    await type(sentBody);
    const sent = await sendNote();

    expect(idsDeMencaoEstrutural(sent.body)).toEqual(["carlos-0003"]);
  });

  it("typing DURING sending and sending fails: retry still takes the choice id", async () => {
    openModoNote();
    await type("fala com @an");
    await chooseInList(0);
    await type("fala com @Ana Lima oi");
    await sendNote();
    const [, options] = createNoteMock.mock.calls[0]! as [unknown, { onError: () => void }];

    await type("x");
    act(() => options.onError());
    expect(screen.getByLabelText(/Message/i)).toHaveValue("fala com @Ana Lima oi\nx");

    createNoteMock.mockClear();
    const retry = await sendNote();
    expect(retry.body, "o retry perdeu a escolha: a nota sairia como texto puro").toBe(
      "fala com @[Ana Lima](mencao:ana-lima-0001) oi\nx",
    );
  });

  it("the NEXT note keeps the chosen mention while the previous one saved it (residue)", async () => {
    openModoNote();
    await type("fala com @an");
    await chooseInList(0);
    await type("fala com @Ana Lima oi");
    await sendNote();
    const [, options] = createNoteMock.mock.calls[0]! as [unknown, { onSuccess: () => void }];


    await type("outra @an");
    await chooseInList(0);
    act(() => options.onSuccess());

    expect(screen.getByLabelText(/Message/i)).toHaveValue("outra @Ana Lima ");
    createNoteMock.mockClear();
    const second = await sendNote();
    expect(second.body, "o sucesso da anterior apagou a escolha desta — sai sem id").toBe(
      "outra @[Ana Lima](mencao:ana-lima-0001)",
    );
  });
});
