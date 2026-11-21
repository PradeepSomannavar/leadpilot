import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { membros } = vi.hoisted(() => ({
  membros: [
    { user_id: "ana-lima-0001", role: "agent", full_name: "Ana Lima" },
    { user_id: "ana-souza-0002", role: "agent", full_name: "Ana Souza" },
    { user_id: "carlos-0003", role: "agent", full_name: "Carlos Dias" },
    // Cadastro sem nome (service role fora do ar): não pode sumir da lista.
    { user_id: "sem-nome-0004", role: "agent", full_name: null },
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
// O seletor de transferência lê a MESMA lista (`membros`) do compositor: é o que
// deixa o teste afirmar que os dois pontos mostram o MESMO rótulo.
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ user: { id: "eu-mesmo-0000" } }),
  // A escolha de contato do Composer lê o país da organização (o exemplo do telefone); sem organização, o Brasil.
  usePaisDaOrgAtiva: () => null,
}));
vi.mock("@/hooks/inbox/useTransferConversation", () => ({
  useTransferConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useContinuarPorOutroNumero", () => ({
  useContinuarPorOutroNumero: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/channels/useChannelSessions", () => ({
  useChannelSessions: () => ({ data: [] }),
  channelLabel: () => "canal",
}));

// O Radix (Dialog e Select) exige recursos que o jsdom não tem.
window.HTMLElement.prototype.scrollIntoView = vi.fn();
window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
window.HTMLElement.prototype.setPointerCapture = vi.fn();
window.HTMLElement.prototype.releasePointerCapture = vi.fn();

import { rotuloDoAtendente } from "@/lib/users/rotulo-do-atendente";

import { Composer } from "@/components/inbox/Composer";
import { ReassignDialog } from "@/components/inbox/ReassignDialog";

function renderComposer() {
  const qc = new QueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <Composer conversationId="conv-1" />
    </QueryClientProvider>,
  );
}

function abrirModoNota() {
  renderComposer();
  fireEvent.click(screen.getByRole("button", { name: /Internal note/i }));
  return screen.getByLabelText(/Message/i);
}

async function digitar(texto: string) {
  const campo = screen.getByLabelText(/Message/i);
  fireEvent.change(campo, { target: { value: texto } });
  return campo;
}

async function listaDeMencao() {
  return await screen.findByRole("listbox", { name: /Agents to mention/i });
}

describe("Composer — menção de atendentes em nota interna", () => {
  beforeEach(() => {
    sendMock.mockClear();
    createNoteMock.mockClear();
    uploadMock.mockClear();
  });

  it("@ na nota abre a lista da org e filtra pelo que foi digitado", async () => {
    abrirModoNota();
    await digitar("fala com @an");

    const lista = await listaDeMencao();
    expect(within(lista).getByRole("option", { name: /ana lima/i })).toBeInTheDocument();
    expect(within(lista).getByRole("option", { name: /ana souza/i })).toBeInTheDocument();
    expect(within(lista).queryByRole("option", { name: /carlos/i })).not.toBeInTheDocument();

    // A query morre no espaço (`@carlos d` não é gatilho): o filtro é pelo
    // pedaço depois do `@`, e o que vem depois do espaço é frase.
    await digitar("fala com @carlos");
    const filtrada = await listaDeMencao();
    expect(within(filtrada).queryByRole("option", { name: /ana lima/i })).not.toBeInTheDocument();
    expect(within(filtrada).getByRole("option", { name: /carlos dias/i })).toBeInTheDocument();
  });

  it("quem não tem nome no cadastro continua na lista — com o rótulo único, nunca com o id (#3023)", async () => {
    abrirModoNota();
    await digitar("@");

    const lista = await listaDeMencao();
    const opcao = within(lista).getByRole("option", { name: /agent 3ck9/i });
    expect(opcao.textContent).toBe("Agent 3CK9");
    expect(opcao.textContent).not.toMatch(/sem-nome/);
    expect(opcao.textContent).not.toMatch(/sem-no/);
  });

  it("escolher quem não tem nome põe o rótulo no campo e o id SÓ no token (#3023)", async () => {
    abrirModoNota();
    const campo = await digitar("fala com @");
    const lista = await listaDeMencao();
    fireEvent.click(within(lista).getByRole("option", { name: /agent 3ck9/i }));

    // O campo mostra o mesmo rótulo — nada de `mencao:sem-nome…` no texto.
    expect(campo).toHaveValue("fala com @Agent 3CK9 ");
    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));

    await waitFor(() => expect(createNoteMock).toHaveBeenCalled());
    const enviado = createNoteMock.mock.calls[0]![0] as { body: string };
    // O id viaja no token (é assim que a notificação acerta a pessoa); o RÓTULO
    // que a tela e a nota mostram não é o id.
    expect(enviado.body).toBe("fala com @[Agent 3CK9](mencao:sem-nome-0004)");
  });

  it("escolher grava no corpo o id da ESCOLHIDA — e o da colega de mesmo nome não", async () => {
    abrirModoNota();
    // O `@` vem NO FIM do que se digitou: é assim que o cursor chega lá na tela
    // (e é o que o teste tem de reproduzir — o gatilho é relativo ao cursor).
    const campo = await digitar("fala com @an");
    const lista = await listaDeMencao();
    fireEvent.click(within(lista).getByRole("option", { name: /ana lima/i }));

    // O campo mostra NOME, não token: quem escreve não lê `mencao:2f9c…`.
    expect(campo).toHaveValue("fala com @Ana Lima ");

    // Continua a frase depois de escolher — o `@` já não está aberto.
    fireEvent.change(campo, { target: { value: "fala com @Ana Lima sobre o orçamento" } });
    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));

    await waitFor(() => expect(createNoteMock).toHaveBeenCalled());
    const enviado = createNoteMock.mock.calls[0]![0] as { conversation_id: string; body: string };
    expect(enviado.conversation_id).toBe("conv-1");
    expect(enviado.body).toBe("fala com @[Ana Lima](mencao:ana-lima-0001) sobre o orçamento");
    expect(enviado.body).not.toContain("ana-souza-0002");
    // Nada sai para o cliente por conta disto.
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("setas escolhem e Enter fecha a menção em vez de salvar a nota", async () => {
    abrirModoNota();
    const campo = await digitar("oi @an");
    await listaDeMencao();

    fireEvent.keyDown(campo, { key: "ArrowDown" });
    fireEvent.keyDown(campo, { key: "Enter" });

    expect(createNoteMock).not.toHaveBeenCalled();
    expect(campo).toHaveValue("oi @Ana Souza "); // primeira seta = segunda da lista
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("Esc fecha a lista e aí o Enter salva a nota de sempre", async () => {
    abrirModoNota();
    const campo = await digitar("oi @an");
    await listaDeMencao();

    fireEvent.keyDown(campo, { key: "Escape" });
    expect(screen.queryByRole("listbox", { name: /Agents to mention/i })).not.toBeInTheDocument();

    fireEvent.keyDown(campo, { key: "Enter" });
    expect(createNoteMock).toHaveBeenCalledWith(
      expect.objectContaining({ conversation_id: "conv-1", body: "oi @an" }),
      expect.anything(),
    );
  });

  it("em RESPOSTA o @ não abre lista nenhuma: menção é assunto de nota", () => {
    renderComposer();
    const campo = screen.getByLabelText(/Message/i);
    fireEvent.change(campo, { target: { value: "oi @an" } });

    expect(screen.queryByRole("listbox", { name: /Agents to mention/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));
    expect(sendMock).toHaveBeenCalledWith(
      expect.objectContaining({ conversation_id: "conv-1", body: "oi @an", type: "text" }),
      expect.anything(),
    );
    expect(createNoteMock).not.toHaveBeenCalled();
  });

  it("nota sem @ nenhum continua saindo igual, sem token algum", () => {
    abrirModoNota();
    fireEvent.change(screen.getByLabelText(/Message/i), { target: { value: "cliente ligou" } });
    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));

    expect(createNoteMock).toHaveBeenCalledWith(
      expect.objectContaining({ conversation_id: "conv-1", body: "cliente ligou" }),
      expect.anything(),
    );
  });
});

describe("o rótulo do atendente sem nome, num lugar só (#3023)", () => {
  it("a lista de transferência mostra o mesmo rótulo — nunca os dígitos do user_id", async () => {
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <ReassignDialog conversationId="conv-1" open onOpenChange={() => {}} />
      </QueryClientProvider>,
    );
    const gatilho = document.getElementById("reassign-target");
    expect(gatilho).not.toBeNull();
    fireEvent.click(gatilho as HTMLElement);

    const lista = await screen.findByRole("listbox");
    const rotulos = within(lista)
      .getAllByRole("option")
      .map((o) => o.textContent ?? "");

    // A MESMA régua das outras telas: nome, senão e-mail, senão `Agent` +
    // sufixo do hash do id — aqui, `Agent 3CK9` para `sem-nome-0004`.
    expect(rotulos.some((r) => r.includes("Agent 3CK9"))).toBe(true);
    // A régua da issue: NENHUM caminho renderiza os 8 primeiros dígitos.
    for (const rotulo of rotulos) {
      expect(rotulo).not.toMatch(/sem-nome|ana-lima|ana-souza|carlos/);
    }
  });

  it("o helper é a fonte: nome cadastrado passa; vazio, em branco ou nulo cai no rótulo único", () => {
    const t = (chave: string) => chave;
    expect(rotuloDoAtendente("Ana Lima", t)).toBe("Ana Lima");
    expect(rotuloDoAtendente(null, t)).toBe("Agent with no name");
    expect(rotuloDoAtendente(undefined, t)).toBe("Agent with no name");
    // `"   "` não é nome de ninguém: sem o trim a opção sairia em branco.
    expect(rotuloDoAtendente("   ", t)).toBe("Agent with no name");
    // O rótulo não é derivado do id: o id não entra na função.
    expect(rotuloDoAtendente(null, t)).not.toMatch(/sem-nome-0004/);
  });
});
