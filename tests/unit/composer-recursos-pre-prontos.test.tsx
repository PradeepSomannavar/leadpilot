import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sendMock = vi.fn();
const postMock = vi.fn();
const getMock = vi.fn();
const fetchMock = vi.fn();

const ORG = "11111111-1111-4111-8111-111111111111";
const TEXTO_ID = "aaaaaaaa-1111-4111-8111-111111111111";
const AUDIO_ID = "bbbbbbbb-2222-4222-8222-222222222222";
const IMAGEM_ID = "cccccccc-3333-4333-8333-333333333333";
const ATALHO_ID = "dddddddd-4444-4444-8444-444444444444";
/** Os caminhos que a rota de upload gera: `<org>/templates/<template>/<uuid>.<ext>`. */
const AUDIO_PATH = `${ORG}/templates/${AUDIO_ID}/0a0b0c0d-0000-4000-8000-000000000001.ogg`;
const IMAGEM_PATH = `${ORG}/templates/${IMAGEM_ID}/0a0b0c0d-0000-4000-8000-000000000002.jpg`;

const RECURSOS = [
  {
    id: TEXTO_ID,
    title: "Boas vindas",
    body: "Hi {{primeiro_nome}}, how are you?",
    shortcut: null,
    owner_user_id: null,
    midias: [],
  },
  {
    id: AUDIO_ID,
    title: "Áudio preço",
    body: "",
    shortcut: null,
    owner_user_id: null,
    midias: [{ storage_path: AUDIO_PATH, media_mime: "audio/ogg", media_size_bytes: 1234 }],
  },
  {
    // O caso do defeito: recurso COM IMAGEM. No caminho próprio (o que saiu) a
    // imagem ficava para trás e só o texto chegava ao campo.
    id: IMAGEM_ID,
    title: "Tabela de preços",
    body: "Olha a tabela, {{primeiro_nome}}",
    shortcut: null,
    owner_user_id: null,
    midias: [{ storage_path: IMAGEM_PATH, media_mime: "image/jpeg", media_size_bytes: 48213 }],
  },
  {
    // A MARCAÇÃO DESLIGADA (#3282): este NÃO sai na barra do Inbox, mas continua
    // no atalho `/`. É o caso que a sabotagem do filtro da barra deixa vermelho.
    id: ATALHO_ID,
    title: "Só por atalho",
    body: "Modelo que ninguém escolhe à mão",
    shortcut: null,
    owner_user_id: null,
    midias: [],
    mostrar_na_barra: false,
  },
];

vi.mock("@/hooks/inbox/useSendMessage", () => ({
  useSendMessage: () => ({ mutate: sendMock, isPending: false }),
}));
vi.mock("@/hooks/inbox/useCreateNote", () => ({
  useCreateNote: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useUploadMedia", () => ({
  useUploadMedia: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useMessageTemplates", () => ({
  // Sem grupo (#3245): a barra e o slash-menu são os de antes dos grupos.
  useGruposDeRespostas: () => ({ data: [] }),
  useMessageTemplates: () => ({ data: RECURSOS, isLoading: false }),
}));
vi.mock("@/hooks/inbox/useDraftReply", () => ({
  useDraftReply: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    post: (...args: unknown[]) => postMock(...args) as Promise<unknown>,
    get: (...args: unknown[]) => getMock(...args) as Promise<unknown>,
  },
}));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  usePermission: () => true,
  // A escolha de contato do Composer lê o país da organização (o exemplo do telefone); sem organização, o Brasil.
  usePaisDaOrgAtiva: () => null,
}));

import { Composer } from "@/components/inbox/Composer";
import { BarraDeRecursos } from "@/components/inbox/composer/BarraDeRecursos";
import { recursosDaBarra, type Recurso } from "@/lib/inbox/recursos";
import { lerRespostaRapidaGravada } from "@/lib/inbox/resposta-rapida";
import {
  RECURSOS_VISIVEIS_RECOLHIDA,
  chaveDaBarra,
  gravarBarraAberta,
  lerBarraAberta,
  recursosVisiveis,
} from "@/lib/inbox/barra-de-respostas";

const CONV = "aaaaaaaa-3333-4000-8000-000000000001";
const texto = RECURSOS[0] as unknown as Recurso;
const audio = RECURSOS[1] as unknown as Recurso;
const imagem = RECURSOS[2] as unknown as Recurso;

function renderComposer(props: Record<string, unknown> = {}) {
  const qc = new QueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <Composer conversationId={CONV} contactName="Ana" {...props} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  // O recolhimento da barra lembra por usuário no `localStorage` (#3282): cada
  // caso começa sem memória, senão um abriria a barra do outro.
  window.localStorage.clear();
  getMock.mockResolvedValue({ data: [], meta: { has_more: false } });
  // Só a rota de mídia do template é chamada: os BYTES de cada entrada de
  // `midias`, pela própria origem — o caminho que o `/` já usava.
  fetchMock.mockResolvedValue({
    ok: true,
    blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: "application/octet-stream" }),
  });
  vi.stubGlobal("fetch", fetchMock);
});

describe("a régua do tipo (ex-`ehRecursoDeAudio`, #3009)", () => {
  it("quem decide é o CAMINHO, não o `media_mime` da linha", () => {
    expect(
      lerRespostaRapidaGravada({
        body: "",
        midias: [{ storage_path: AUDIO_PATH, media_mime: "image/jpeg", media_size_bytes: 1 }],
      }),
    ).toMatchObject({ ok: true, tipo: "audio", audios: 1, imagens: 0 });
    expect(
      lerRespostaRapidaGravada({
        body: "Olha a tabela",
        midias: [{ storage_path: IMAGEM_PATH, media_mime: "audio/ogg", media_size_bytes: 1 }],
      }),
    ).toMatchObject({ ok: true, tipo: "texto+imagem", audios: 0, imagens: 1 });
  });
});

describe("BarraDeRecursos", () => {
  it("um botão por título e o clique escolhe o recurso", () => {
    const onEscolher = vi.fn();
    render(<BarraDeRecursos recursos={[texto, audio, imagem]} onEscolher={onEscolher} />);
    fireEvent.click(screen.getByRole("button", { name: /boas vindas/i }));
    expect(onEscolher).toHaveBeenCalledWith(expect.objectContaining({ id: TEXTO_ID }));
  });
});

describe("Composer + recursos pré-prontos", () => {
  it("(a) recurso SÓ DE TEXTO põe o texto NO CAMPO, editável, e NÃO envia sozinho", () => {
    renderComposer();

    fireEvent.click(screen.getByRole("button", { name: /boas vindas/i }));

    const campo = screen.getByLabelText(/Message/i);
    expect(campo).toHaveValue("Hi Ana, how are you?");
    // Editável: o operador ainda decide o que sai.
    expect(campo).not.toBeDisabled();
    // O critério central da issue: nenhum envio no clique.
    expect(sendMock).not.toHaveBeenCalled();
    // Sem mídia não há fila: nenhum diálogo de anexo abre.
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("(b) recurso de ÁUDIO põe a mídia na FILA DE ANEXOS, sem enviar no clique", async () => {
    renderComposer();

    fireEvent.click(screen.getByRole("button", { name: /áudio preço/i }));

    // A fila de anexos que já existia — com prévia — e não mais a barra de
    // "anexo-de-recurso-pendente" do caminho próprio (essa saiu).
    const fila = await screen.findByRole("dialog");
    expect(within(fila).getByText(AUDIO_PATH.split("/").pop() as string)).toBeInTheDocument();
    expect(screen.queryByTestId("anexo-de-recurso-pendente")).toBeNull();
    // Os bytes vieram da MESMA rota do `/`.
    expect(fetchMock).toHaveBeenCalledWith(`/api/v1/message-templates/${AUDIO_ID}/midias/0`);
    // Armar não envia.
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("(d) ⭐ recurso COM IMAGEM: a imagem chega à FILA com prévia e o texto vira LEGENDA", async () => {
    renderComposer();

    fireEvent.click(screen.getByRole("button", { name: /tabela de preços/i }));

    const fila = await screen.findByRole("dialog");
    // A prévia da imagem — exatamente o que o caminho próprio PERDIA.
    expect(within(fila).getByRole("img")).toBeInTheDocument();
    // O corpo interpolado entra como LEGENDA, não no campo: o texto não pode
    // estar nos dois lugares, senão a mensagem sairia duplicada.
    expect(within(fila).getByLabelText("Caption")).toHaveValue("Olha a tabela, Ana");
    expect(screen.getByLabelText(/Message/i)).toHaveValue("");
    expect(fetchMock).toHaveBeenCalledWith(`/api/v1/message-templates/${IMAGEM_ID}/midias/0`);
    // E o clique não enviou nada.
    expect(sendMock).not.toHaveBeenCalled();
  });

  it.each([
    ["pela barra", () => fireEvent.click(screen.getByRole("button", { name: /áudio preço/i }))],
    [
      "pelo /",
      () => {
        fireEvent.change(screen.getByLabelText(/Message/i), { target: { value: "/áudio" } });
        fireEvent.click(within(screen.getByRole("listbox")).getByText("Áudio preço"));
      },
    ],
  ])("(f) depois de um recurso de áudio escolhido %s, o próximo `/` abre o menu", async (_, escolher) => {
    renderComposer();

    escolher();
    const fila = await screen.findByRole("dialog");
    fireEvent.click(within(fila).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.change(screen.getByLabelText(/Message/i), { target: { value: "/boas" } });
    expect(within(screen.getByRole("listbox")).getByText("Boas vindas")).toBeInTheDocument();
  });
});

/** Oito respostas: duas a mais que a linha recolhida. */
const MUITAS = Array.from({ length: 8 }, (_, i) => ({
  id: `rrrrrrrr-0000-4000-8000-00000000000${i}`,
  title: `Resposta ${i + 1}`,
  body: "",
  shortcut: null,
  owner_user_id: null,
  midias: [],
})) as unknown as Recurso[];

describe("recursosDaBarra — a marcação desligada sai da barra, não da resposta", () => {
  const comChave = (mostrar_na_barra: boolean | null | undefined, id: string): Recurso =>
    ({ id, title: id, body: "", midias: [], mostrar_na_barra }) as unknown as Recurso;

  it("desmarcada (`false` EXPLÍCITO) sai da barra", () => {
    const daBarra = recursosDaBarra([
      comChave(true, "ligada"),
      comChave(false, "desligada"),
      comChave(null, "sem-valor"),
      comChave(undefined, "sem-chave"),
    ]);
    expect(daBarra.map((r) => r.id)).toEqual(["ligada", "sem-valor", "sem-chave"]);
  });

  it("marcação AUSENTE ou null aparece: padrão ligado para quem nunca mexeu", () => {
    // O caso da organização anterior à migration 0742: a linha chega SEM a
    // coluna, e a barra tem de mostrar TUDO, como antes da issue.
    const antigas = [
      { id: "a", title: "a", body: "" },
      { id: "b", title: "b", body: "", mostrar_na_barra: null },
    ] as unknown as Recurso[];
    expect(recursosDaBarra(antigas)).toHaveLength(2);
  });
});

describe("recursosVisiveis — a contagem do recolhimento", () => {
  it("recolhida com mais que uma linha: mostra a linha e conta o resto", () => {
    const { visiveis, restantes } = recursosVisiveis(MUITAS, false);
    expect(visiveis).toHaveLength(RECURSOS_VISIVEIS_RECOLHIDA);
    expect(restantes).toBe(MUITAS.length - RECURSOS_VISIVEIS_RECOLHIDA);
  });

  it("aberta mostra todas e não sobra nada a contar", () => {
    const { visiveis, restantes } = recursosVisiveis(MUITAS, true);
    expect(visiveis).toHaveLength(MUITAS.length);
    expect(restantes).toBe(0);
  });

  it("cabe na linha: nada a abrir — evita o 'mais (0)'", () => {
    const { visiveis, restantes } = recursosVisiveis(MUITAS.slice(0, 3), false);
    expect(visiveis).toHaveLength(3);
    expect(restantes).toBe(0);
  });
});

describe("BarraDeRecursos — marcação e recolhimento na tela (#3282)", () => {
  it("desmarcada some da barra e CONTINUA no atalho /", () => {
    renderComposer();

    const barra = screen.getByTestId("barra-de-recursos");
    // Some da barra...
    expect(within(barra).queryByRole("button", { name: /só por atalho/i })).toBeNull();
    // ...e as marcadas seguem ali.
    expect(within(barra).getByRole("button", { name: /boas vindas/i })).toBeInTheDocument();

    // ...mas o `/` continua listando TODAS — inclusive a desmarcada.
    fireEvent.change(screen.getByLabelText(/Message/i), { target: { value: "/" } });
    const menu = screen.getByRole("listbox");
    expect(within(menu).getByText("Só por atalho")).toBeInTheDocument();
    expect(within(menu).getByText("Boas vindas")).toBeInTheDocument();
  });

  it("recolhida mostra uma linha com 'mais (N)', e o aberto sobrevive ao recarregar para o MESMO usuário", () => {
    const { unmount } = render(
      <BarraDeRecursos recursos={MUITAS} onEscolher={vi.fn()} usuarioId="u-1" />,
    );
    const barra = screen.getByTestId("barra-de-recursos");
    // Uma linha: RECURSOS_VISIVEIS_RECOLHIDA botões + o "mais (N)".
    expect(within(barra).getAllByRole("button")).toHaveLength(RECURSOS_VISIVEIS_RECOLHIDA + 1);
    const mais = within(barra).getByRole("button", { name: "more (2)" });
    expect(within(barra).queryByRole("button", { name: /Resposta 8/i })).toBeNull();

    // Abrir mostra o resto.
    fireEvent.click(mais);
    const aberta = screen.getByTestId("barra-de-recursos");
    expect(within(aberta).getByRole("button", { name: /Resposta 8/i })).toBeInTheDocument();
    expect(within(aberta).queryByRole("button", { name: /mais \(/i })).toBeNull();

    // "Recarregar a página" do mesmo usuário: a barra volta ABERTA.
    unmount();
    render(<BarraDeRecursos recursos={MUITAS} onEscolher={vi.fn()} usuarioId="u-1" />);
    const recarregada = screen.getByTestId("barra-de-recursos");
    expect(within(recarregada).getByRole("button", { name: /Resposta 8/i })).toBeInTheDocument();
    expect(within(recarregada).queryByRole("button", { name: /mais \(/i })).toBeNull();
  });

  it("a memória do recolhimento é POR usuário", () => {
    // O colega que entra no MESMO navegador não herda o aberto do outro.
    gravarBarraAberta(window.localStorage, chaveDaBarra("u-1"), true);
    expect(lerBarraAberta(window.localStorage, chaveDaBarra("u-1"))).toBe(true);
    expect(lerBarraAberta(window.localStorage, chaveDaBarra("u-2"))).toBe(false);
  });
});

describe("Composer + recursos pré-prontos: o rascunho que já está no campo (#3354)", () => {
  const RASCUNHO = "Oi Ana, já confirmo o horário com a equipe";
  const DICA_DE_SEMPRE = "Prepares in the composer — you review and send";

  function escrever(valor: string) {
    const campo = screen.getByLabelText(/Message/i);
    fireEvent.change(campo, { target: { value: valor } });
    return campo;
  }

  it("(g) recurso de TEXTO com rascunho: o rascunho fica, e o botão diz por que está desligado", () => {
    renderComposer();
    const campo = escrever(RASCUNHO);

    const botao = screen.getByRole("button", { name: /boas vindas/i });
    fireEvent.click(botao);

    // O que importa a quem atende: a frase escrita continua ali.
    expect(campo).toHaveValue(RASCUNHO);
    expect(botao).toBeDisabled();
    expect(botao).toHaveAttribute("title", expect.stringContaining("replaces the text in the field"));

    // Enviou ou apagou o rascunho: a barra volta a valer.
    escrever("");
    expect(botao).toBeEnabled();
  });

  it.each([
    ["IMAGEM", /tabela de preços/i],
    ["Audio", /áudio preço/i],
  ])(
    "(h) recurso de %s com rascunho: o campo não é zerado e nada entra na fila",
    async (_, nome) => {
      renderComposer();
      const campo = escrever(RASCUNHO);

      fireEvent.click(screen.getByRole("button", { name: nome }));
      // A mídia chega depois do `fetch` dos bytes: dá a vez a ele antes de olhar.
      await act(async () => {
        await new Promise((resolver) => setTimeout(resolver, 0));
      });

      expect(campo).toHaveValue(RASCUNHO);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining("/midias/"));
    },
  );

  it("(i) campo vazio ou só com o `/` em curso: a barra segue ligada e troca o comando, como o menu", () => {
    renderComposer();
    const botao = screen.getByRole("button", { name: /boas vindas/i });
    expect(botao).toBeEnabled();

    escrever("/boa");
    expect(botao).toBeEnabled();
    fireEvent.click(botao);
    expect(screen.getByLabelText(/Message/i)).toHaveValue("Hi Ana, how are you?");
  });

  it("(j) resposta barrada com texto no campo: a dica não manda apagar o que o campo travado não deixa", () => {
    // O texto sugerido por integração (#1611) entra pelo `initialDraft`, e a
    // janela de 24h pode estar fechada: o campo nasce travado, com texto.
    renderComposer({ janelaFechada: "Janela de 24h fechada", initialDraft: RASCUNHO });

    const botao = screen.getByRole("button", { name: /boas vindas/i });
    expect(screen.getByLabelText(/Message/i)).toBeDisabled();
    expect(botao).toBeDisabled();
    // O motivo é a janela, não o rascunho: a dica continua a de sempre.
    expect(botao).toHaveAttribute("title", DICA_DE_SEMPRE);
  });
});

describe("Composer + recursos: o clique injeta, e o operador decide o resto (#2833)", () => {
  function campo() {
    return screen.getByLabelText(/Message/i) as HTMLTextAreaElement;
  }

  it("(e) digitar por cima do texto injetado: o Enviar leva o texto EDITADO, e nada sai antes", () => {
    renderComposer();

    fireEvent.click(screen.getByRole("button", { name: /boas vindas/i }));
    expect(campo().value).toBe("Hi Ana, how are you?");

    // O atendente completa a frase como faria escrevendo do zero.
    const editado = `${campo().value} O horário é 14h.`;
    fireEvent.change(campo(), { target: { value: editado } });
    expect(campo().value).toBe(editado);
    // Editar não é enviar: quem manda é o botão, um clique humano depois.
    expect(sendMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(sendMock).toHaveBeenCalledTimes(1);
    // O corpo é o do CAMPO, não o do recurso: o ajuste do operador é o que sai.
    expect(sendMock.mock.calls[0]?.[0]).toMatchObject({ body: editado, type: "text" });
  });

  it("(k) áudio: cancelar a prévia não envia, não sobe byte e libera a próxima escolha", async () => {
    renderComposer();

    fireEvent.click(screen.getByRole("button", { name: /áudio preço/i }));
    const fila = await screen.findByRole("dialog");
    fireEvent.click(within(fila).getByRole("button", { name: "Cancel" }));

    // Desistir fecha a prévia sem mandar nada — nem mensagem, nem upload.
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sendMock).not.toHaveBeenCalled();
    expect(postMock).not.toHaveBeenCalled();

    // E a fila não ficou presa: o mesmo recurso abre de novo.
    fireEvent.click(screen.getByRole("button", { name: /áudio preço/i }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("(l) ⭐ controle: o `/` e a barra entregam o MESMO texto para o mesmo contato", () => {
    renderComposer();

    fireEvent.click(screen.getByRole("button", { name: /boas vindas/i }));
    const pelaBarra = campo().value;

    // Mesmo recurso pelo atalho `/`, com o campo limpo antes.
    fireEvent.change(campo(), { target: { value: "" } });
    fireEvent.change(campo(), { target: { value: "/boas" } });
    fireEvent.click(within(screen.getByRole("listbox")).getByText("Boas vindas"));
    const peloMenu = campo().value;

    // Um caminho só de interpolação: `{{primeiro_nome}}` virou "Ana" nos dois,
    // e a barra não tem regra própria que possa divergir do `/`.
    expect(pelaBarra).toBe("Hi Ana, how are you?");
    expect(peloMenu).toBe(pelaBarra);
    expect(sendMock).not.toHaveBeenCalled();
  });
});
