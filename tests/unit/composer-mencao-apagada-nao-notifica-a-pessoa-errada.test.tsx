import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { membros } = vi.hoisted(() => ({
  membros: [
    // O rótulo é o MESMO — é o que a issue mede. O que difere é o `user_id`,
    // que é o que sai no token (e para onde a notificação vai).
    { user_id: "ana-lima-0001", role: "agent", full_name: "Ana Lima" },
    { user_id: "ana-lima-0002", role: "agent", full_name: "Ana Lima" },
    { user_id: "so-ana-0003", role: "agent", full_name: "Ana" },
    { user_id: "outra-ana-0004", role: "agent", full_name: "Ana" },
    // Uma pessoa de rótulo DIFERENTE: é o controle de "apagou uma, sobrou a outra".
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
  // Sem grupo (#3245): a barra e o slash-menu são os de antes dos grupos.
  useGruposDeRespostas: () => ({ data: [] }),
  useMessageTemplates: () => ({ data: [], isLoading: false }) }));
vi.mock("@/hooks/inbox/useDraftReply", () => ({
  useDraftReply: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({ data: membros, isLoading: false }),
}));

import { Composer } from "@/components/inbox/Composer";
import { idsDeMencaoEstrutural } from "@/lib/notifications/mentions";

function abrirModoNota() {
  const qc = new QueryClient();
  render(
    <QueryClientProvider client={qc}>
      <Composer conversationId="conv-1" />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: /Internal note/i }));
  return screen.getByLabelText(/Message/i);
}

async function digitar(texto: string) {
  const campo = screen.getByLabelText(/Message/i);
  fireEvent.change(campo, { target: { value: texto } });
  return campo;
}

async function escolherNaLista(indice: number) {
  const lista = await screen.findByRole("listbox", { name: /Agents to mention/i });
  // As duas opções têm o MESMO rótulo: quem distingue é a POSIÇÃO na lista,
  // que segue a ordem dos membros (`membros[0]` → 0001, `membros[1]` → 0002).
  fireEvent.click(within(lista).getAllByRole("option", { name: /ana lima/i })[indice]!);
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

async function enviarNota() {
  fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));
  await waitFor(() => expect(createNoteMock).toHaveBeenCalled());
  return createNoteMock.mock.calls[0]![0] as { conversation_id: string; body: string };
}

describe("menção apagada não notifica a pessoa errada", () => {
  beforeEach(() => {
    sendMock.mockClear();
    createNoteMock.mockClear();
    uploadMock.mockClear();
  });

  it("⭐ escolher a 1ª Ana, apagar, escolher a 2ª: o token que sai é o da 2ª", async () => {
    abrirModoNota();
    await digitar("fala com @an");
    await escolherNaLista(0); // pessoa 1
    expect(screen.getByLabelText(/Message/i)).toHaveValue("fala com @Ana Lima ");

    // O gesto da issue: apaga a menção inteira do texto.
    await digitar("fala com ");
    await digitar("fala com @an");
    await escolherNaLista(1); // pessoa 2

    await digitar("fala com @Ana Lima sobre o orçamento");
    const enviado = await enviarNota();

    expect(enviado.conversation_id).toBe("conv-1");
    expect(enviado.body, "a escolha APAGADA roubou a menção: o sino chamaria a pessoa errada").toBe(
      "fala com @[Ana Lima](mencao:ana-lima-0002) sobre o orçamento",
    );
    expect(enviado.body).not.toContain("ana-lima-0001");
    expect(sendMock, "nota interna não sai para o cliente").not.toHaveBeenCalled();
  });

  it("controle: escolher a 1ª e NÃO apagar grava o id da 1ª", async () => {
    // Sem este caso, uma correção que sempre preferisse a última escolha
    // passaria no ⭐ — trocando a pessoa errada por outra.
    abrirModoNota();
    await digitar("fala com @an");
    await escolherNaLista(0);

    await digitar("fala com @Ana Lima sobre o orçamento");
    const enviado = await enviarNota();

    expect(enviado.body).toBe("fala com @[Ana Lima](mencao:ana-lima-0001) sobre o orçamento");
    expect(enviado.body).not.toContain("ana-lima-0002");
  });

  it("apagar Ana e depois escolhê-la de novo não deixa a escolha antiga roubar o nome contido em Ana Lima", async () => {
    abrirModoNota();
    await digitar("fala com @an");
    const lista = await screen.findByRole("listbox", { name: /Agents to mention/i });
    fireEvent.click(within(lista).getAllByRole("option", { name: /^Ana$/i })[0]!);
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    await digitar("fala com @Ana e @an");
    await escolherNaLista(0);
    await digitar("fala com @Ana Lima");
    await digitar("fala com @Ana Lima e @an");
    const outraLista = await screen.findByRole("listbox", { name: /Agents to mention/i });
    fireEvent.click(within(outraLista).getAllByRole("option", { name: /^Ana$/i })[1]!);
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const enviado = await enviarNota();
    expect(enviado.body).toBe("fala com @[Ana Lima](mencao:ana-lima-0001) e @[Ana](mencao:outra-ana-0004)");
    expect(enviado.body).not.toContain("mencao:so-ana-0003");
  });

  it("duas menções legítimas no texto: dois tokens, um de cada Ana (a poda não derruba escolha viva)", async () => {
    abrirModoNota();
    await digitar("fala com @an");
    await escolherNaLista(0);
    await digitar("fala com @Ana Lima e @an");
    await escolherNaLista(1);

    await digitar("fala com @Ana Lima e @Ana Lima sobre o orçamento");
    const enviado = await enviarNota();

    expect(enviado.body).toBe(
      "fala com @[Ana Lima](mencao:ana-lima-0001) e @[Ana Lima](mencao:ana-lima-0002) sobre o orçamento",
    );
  });

  it("⭐ apagar a PRIMEIRA de duas menções homônimas: a lista fica com a SEGUNDA, e é ela que recebe", async () => {
    abrirModoNota();
    await digitar("fala com @an");
    await escolherNaLista(0); // pessoa 1, na 1ª ocorrência
    await digitar("fala com @Ana Lima e @an");
    await escolherNaLista(1); // pessoa 2, na 2ª ocorrência

    // O gesto: apaga a PRIMEIRA menção inteira (e o espaço dela).
    await digitar("fala com e @Ana Lima sobre o orçamento");
    const enviado = await enviarNota();

    expect(idsDeMencaoEstrutural(enviado.body), "o aviso foi para quem foi APAGADO").toEqual([
      "ana-lima-0002",
    ]);
    expect(enviado.body).not.toContain("ana-lima-0001");
  });

  it("apagar a única menção: a nova gravação não leva token nenhum (ninguém é avisado)", async () => {
    abrirModoNota();
    await digitar("fala com @an");
    await escolherNaLista(0);
    await digitar("fala com ");

    const enviado = await enviarNota();

    expect(enviado.body).toBe("fala com");
    expect(idsDeMencaoEstrutural(enviado.body)).toEqual([]);
    expect(enviado.body).not.toContain("mencao:");
  });

  it("duas pessoas diferentes, uma apagada: a lista fica só com a que ficou no texto", async () => {
    abrirModoNota();
    await digitar("fala com @an");
    await escolherNaLista(0); // Ana Lima (pessoa 1)
    await digitar("fala com @Ana Lima e @ca");
    const lista = await screen.findByRole("listbox", { name: /Agents to mention/i });
    fireEvent.click(within(lista).getAllByRole("option", { name: /carlos/i })[0]!);
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

    // Apaga a Ana Lima; o Carlos Dias continua no texto.
    const enviadoBody = "fala com @Carlos Dias sobre o orçamento";
    await digitar(enviadoBody);
    const enviado = await enviarNota();

    expect(idsDeMencaoEstrutural(enviado.body)).toEqual(["carlos-0003"]);
  });

  it("digitar DURANTE o envio e o envio falhar: o retry ainda leva o id da escolha", async () => {
    abrirModoNota();
    await digitar("fala com @an");
    await escolherNaLista(0);
    await digitar("fala com @Ana Lima oi");
    await enviarNota();
    const [, opcoes] = createNoteMock.mock.calls[0]! as [unknown, { onError: () => void }];

    await digitar("x"); // a próxima nota começa enquanto a 1ª ainda está no ar
    act(() => opcoes.onError());
    expect(screen.getByLabelText(/Message/i)).toHaveValue("fala com @Ana Lima oi\nx");

    createNoteMock.mockClear();
    const retry = await enviarNota();
    expect(retry.body, "o retry perdeu a escolha: a nota sairia como texto puro").toBe(
      "fala com @[Ana Lima](mencao:ana-lima-0001) oi\nx",
    );
  });

  it("a nota SEGUINTE mantém a menção escolhida enquanto a anterior salvava (resíduo)", async () => {
    abrirModoNota();
    await digitar("fala com @an");
    await escolherNaLista(0);
    await digitar("fala com @Ana Lima oi");
    await enviarNota();
    const [, opcoes] = createNoteMock.mock.calls[0]! as [unknown, { onSuccess: () => void }];

    // A próxima nota começa (e a menção dela é escolhida) com a 1ª no ar.
    await digitar("outra @an");
    await escolherNaLista(0);
    act(() => opcoes.onSuccess());

    expect(screen.getByLabelText(/Message/i)).toHaveValue("outra @Ana Lima ");
    createNoteMock.mockClear();
    const segunda = await enviarNota();
    expect(segunda.body, "o sucesso da anterior apagou a escolha desta — sai sem id").toBe(
      "outra @[Ana Lima](mencao:ana-lima-0001)",
    );
  });
});
