import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { ApiError } from "@/lib/api/types";
import type { EstadoDoMapeamento, EtapaDoFunil } from "@/hooks/pipelines/useAgentMapping";

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

import { apiClient } from "@/lib/api/client";
import { toast } from "sonner";
import {
  StagesSection,
  contagemDeNegocios,
  destinosPossiveis,
  papelDaEtapa,
  patchDePapel,
  ROTULO,
  vizinhoAoMover,
} from "./_stages";

// Polyfills que o Radix Select exige e o jsdom não tem.
window.HTMLElement.prototype.scrollIntoView = vi.fn();
window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
window.HTMLElement.prototype.setPointerCapture = vi.fn();
window.HTMLElement.prototype.releasePointerCapture = vi.fn();
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const PIPE = "11111111-1111-4111-8111-111111111111";

/** O funil que o gatilho semeia — o que a clínica vê no primeiro login, encurtado. */
const ETAPAS: EtapaDoFunil[] = [
  { id: "e1", name: "Carrinho abandonado", is_won: false, is_lost: false },
  { id: "e2", name: "Aguardando pagamento", is_won: false, is_lost: false },
  { id: "e3", name: "Pago", is_won: true, is_lost: false },
  { id: "e4", name: "Canceled", is_won: false, is_lost: true },
];

const VAZIO = {
  new: null,
  contacted: null,
  qualifying: null,
  qualified: null,
  negotiating: null,
  won: null,
  lost: null,
};

function estado(
  over: Partial<EstadoDoMapeamento["mapeamento"]> = {},
  etapas: EtapaDoFunil[] = ETAPAS,
): EstadoDoMapeamento {
  return { etapas, mapeamento: { ...VAZIO, ...over } };
}

function montar() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <StagesSection pipelineId={PIPE} ancoraMapeamento={`mapeamento-${PIPE}`} />
    </QueryClientProvider>,
  );
}

function leiturasDoFunil() {
  return vi
    .mocked(apiClient.get)
    .mock.calls.filter(([rota]) => String(rota).includes("/agent-mapping"));
}

/** Abre um seletor e devolve os rótulos oferecidos. */
async function opcoesNaTela(user: ReturnType<typeof userEvent.setup>, testid: string) {
  await user.click(screen.getByTestId(testid));
  const lista = await screen.findByRole("listbox");
  return within(lista)
    .getAllByRole("option")
    .map((o) => o.textContent);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiClient.get).mockResolvedValue({ data: estado() });
});

describe("patchDePapel — só o que muda viaja", () => {
  it("marcar fechamento numa etapa comum manda só is_won", () => {
    expect(patchDePapel(ETAPAS[0]!, "won")).toEqual({ is_won: true });
  });

  it("marcar fechamento na etapa de PERDA solta o papel antigo junto", () => {
    expect(patchDePapel(ETAPAS[3]!, "won")).toEqual({ is_won: true, is_lost: false });
  });

  it("«nada especial» numa etapa comum não gera pedido nenhum", () => {
    // Um PATCH vazio seria 422 «Nada para alterar» — erro na cara de quem
    // reabriu a lista e escolheu o que já estava lá.
    expect(patchDePapel(ETAPAS[0]!, "nenhum")).toEqual({});
  });

  it("«nada especial» na etapa de fechamento pede a desmarcação (e a API recusa)", () => {
    expect(patchDePapel(ETAPAS[2]!, "nenhum")).toEqual({ is_won: false });
    expect(papelDaEtapa(ETAPAS[2]!)).toBe("won");
  });
});

describe("destinosPossiveis — para onde os negócios podem ir", () => {
  it("exclui a própria etapa, a de fechamento e a de perda", () => {
    expect(destinosPossiveis(ETAPAS, "e1").map((e) => e.id)).toEqual(["e2"]);
  });

  it("funil sem etapa comum sobrando não oferece destino nenhum", () => {
    expect(destinosPossiveis([ETAPAS[0]!, ETAPAS[2]!, ETAPAS[3]!], "e1")).toEqual([]);
  });

  it("a etapa de PERDA sozinha já é excluída", () => {
    const semGanho = [ETAPAS[0]!, ETAPAS[1]!, ETAPAS[3]!];
    expect(destinosPossiveis(semGanho, "e1").map((e) => e.id)).toEqual(["e2"]);
  });

  it("a etapa de GANHO sozinha já é excluída", () => {
    const semPerda = [ETAPAS[0]!, ETAPAS[1]!, ETAPAS[2]!];
    expect(destinosPossiveis(semPerda, "e1").map((e) => e.id)).toEqual(["e2"]);
  });
});

describe("contagemDeNegocios — a tela recompõe a frase, então pluraliza", () => {
  it("um negócio não vira «1 negócios»", () => {
    expect(contagemDeNegocios(1)).toBe("1 deal");
  });

  it("zero e muitos ficam no plural", () => {
    expect(contagemDeNegocios(0)).toBe("0 deals");
    expect(contagemDeNegocios(38)).toBe("38 deals");
  });
});

describe("vizinhoAoMover — a coluna da esquerda depois do passo", () => {
  it("subir a terceira coluna a deixa depois da PRIMEIRA", () => {
    expect(vizinhoAoMover(ETAPAS, 2, "subir")).toBe("e1");
  });

  it("subir a segunda coluna a deixa em primeiro (sem vizinha à esquerda)", () => {
    expect(vizinhoAoMover(ETAPAS, 1, "subir")).toBeNull();
  });

  it("descer a primeira coluna a deixa depois da segunda", () => {
    expect(vizinhoAoMover(ETAPAS, 0, "descer")).toBe("e2");
  });
});

describe("StagesSection — a linha se explica sozinha", () => {
  it("cada controle tem rótulo NOS DOIS layouts — cabeçalho no desktop, na linha no celular", async () => {
    montar();
    await screen.findByTestId("nome-e1");

    // Desktop: o cabeçalho de colunas.
    const cabecalho = within(screen.getByTestId("etapas-cabecalho"));
    for (const texto of [ROTULO.nome, ROTULO.ordem, ROTULO.papel]) {
      expect(cabecalho.getByText(texto)).toBeInTheDocument();
    }

    const linha = within(screen.getByTestId("etapa-e1"));
    expect(linha.getByText(ROTULO.nome)).toBeInTheDocument();
    expect(linha.getByText(ROTULO.ordem)).toBeInTheDocument();
    expect(linha.getByText(ROTULO.papel)).toBeInTheDocument();

    // E o seletor mostra o rótulo que só faz sentido debaixo deles.
    expect(screen.getByTestId("papel-e3")).toHaveTextContent("This is where the client closes");
    expect(screen.getByTestId("papel-e1")).toHaveTextContent("Nothing special");
  });
});

describe("StagesSection — renomear, criar e reordenar", () => {
  it("renomear salva ao CONFIRMAR, nunca a cada tecla", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.patch).mockResolvedValue({ data: { etapas: [] } });
    montar();
    const campo = await screen.findByTestId("nome-e1");

    await user.clear(campo);
    await user.type(campo, "Primeira consulta");
    // Cinco letras digitadas, zero PATCH: um por tecla gravaria "P", "Pr", "Pri"…
    expect(apiClient.patch).not.toHaveBeenCalled();

    await user.tab();
    await waitFor(() => expect(apiClient.patch).toHaveBeenCalledTimes(1));
    expect(vi.mocked(apiClient.patch).mock.calls[0]).toEqual([
      `/api/v1/pipelines/${PIPE}/stages/e1`,
      { name: "Primeira consulta" },
    ]);
  });

  it("sair do campo sem mudar nada não manda pedido nenhum", async () => {
    const user = userEvent.setup();
    montar();
    const campo = await screen.findByTestId("nome-e1");
    await user.click(campo);
    await user.tab();
    expect(apiClient.patch).not.toHaveBeenCalled();
  });

  it("acrescentar etapa manda o nome para o fim do funil e relê", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.post).mockResolvedValue({ data: { etapas: [] } });
    montar();
    await screen.findByTestId("nome-e1");

    await user.click(screen.getByTestId("nova-etapa"));
    await user.type(screen.getByTestId("nova-etapa-nome"), "Follow-up");
    await user.click(screen.getByTestId("nova-etapa-criar"));

    await waitFor(() => expect(apiClient.post).toHaveBeenCalledTimes(1));
    expect(vi.mocked(apiClient.post).mock.calls[0]).toEqual([
      `/api/v1/pipelines/${PIPE}/stages`,
      { name: "Follow-up" },
    ]);
    // Releitura: a etapa nova precisa aparecer sem F5.
    await waitFor(() => expect(leiturasDoFunil()).toHaveLength(2));
  });

  it("subir uma coluna manda a VIZINHA DA ESQUERDA, não um número de posição", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.patch).mockResolvedValue({ data: { etapas: [] } });
    montar();
    await screen.findByTestId("nome-e1");

    await user.click(screen.getByTestId("subir-e3"));
    await waitFor(() => expect(apiClient.patch).toHaveBeenCalledTimes(1));
    expect(vi.mocked(apiClient.patch).mock.calls[0]![1]).toEqual({ depois_de: "e1" });
  });

  it("a primeira coluna não sobe e a última não desce", async () => {
    montar();
    await screen.findByTestId("nome-e1");
    expect(screen.getByTestId("subir-e1")).toBeDisabled();
    expect(screen.getByTestId("descer-e4")).toBeDisabled();
    expect(screen.getByTestId("descer-e1")).toBeEnabled();
  });
});

describe("StagesSection — a marcação de fechamento", () => {
  it("avisa CITANDO A ETAPA que perde a marcação, e não envia antes de confirmar", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.patch).mockResolvedValue({ data: { etapas: [] } });
    montar();
    await screen.findByTestId("nome-e1");

    await user.click(screen.getByTestId("papel-e2"));
    await user.click(await screen.findByRole("option", { name: "This is where the client closes" }));

    const aviso = await screen.findByTestId("confirmar-papel-e2");
    // O nome, não um aviso genérico: «Pago» é a coluna que vai deixar de fechar.
    expect(aviso).toHaveTextContent("Only one stage can be the closing one.");
    expect(aviso).toHaveTextContent("unmarks «Pago»");
    expect(apiClient.patch).not.toHaveBeenCalled();

    await user.click(screen.getByTestId("confirmar-papel-sim-e2"));
    await waitFor(() => expect(apiClient.patch).toHaveBeenCalledTimes(1));
    expect(vi.mocked(apiClient.patch).mock.calls[0]![1]).toEqual({ is_won: true });
  });

  it("cancelar o aviso não grava nada", async () => {
    const user = userEvent.setup();
    montar();
    await screen.findByTestId("nome-e1");

    await user.click(screen.getByTestId("papel-e2"));
    await user.click(await screen.findByRole("option", { name: "This is where the client closes" }));
    await user.click(within(await screen.findByTestId("confirmar-papel-e2")).getByText("Cancel"));

    expect(screen.queryByTestId("confirmar-papel-e2")).not.toBeInTheDocument();
    expect(apiClient.patch).not.toHaveBeenCalled();
  });

  it("funil SEM etapa de fechamento não inventa aviso — marca direto", async () => {
    const user = userEvent.setup();
    const semGanho: EtapaDoFunil[] = [
      { id: "e1", name: "First contact", is_won: false, is_lost: false },
      { id: "e2", name: "Avaliação", is_won: false, is_lost: false },
    ];
    vi.mocked(apiClient.get).mockResolvedValue({ data: estado({}, semGanho) });
    vi.mocked(apiClient.patch).mockResolvedValue({ data: { etapas: [] } });
    montar();
    await screen.findByTestId("nome-e2");

    await user.click(screen.getByTestId("papel-e2"));
    await user.click(await screen.findByRole("option", { name: "This is where the client closes" }));

    // Nada a desmarcar: um aviso aqui seria falso ("desmarca «undefined»").
    expect(screen.queryByTestId("confirmar-papel-e2")).not.toBeInTheDocument();
    await waitFor(() => expect(apiClient.patch).toHaveBeenCalledTimes(1));
  });

  it("tirar a marcação: a recusa do servidor chega inteira e o seletor não mente", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.patch).mockRejectedValue(
      new ApiError(
        422,
        "unprocessable_entity",
        undefined,
        "r",
        "The stage «Pago» is this pipeline's won stage and the pipeline needs one. Mark ANOTHER stage as won — the mark moves, it isn't deleted.",
      ),
    );
    montar();
    await screen.findByTestId("nome-e1");

    await user.click(screen.getByTestId("papel-e3"));
    await user.click(await screen.findByRole("option", { name: "Nothing special" }));

    expect(await screen.findByTestId("etapa-erro-e3")).toHaveTextContent(
      "Mark ANOTHER stage as won — the mark moves, it isn't deleted.",
    );
    // O seletor volta a dizer o que o BANCO tem — deixá-lo em «nenhuma» faria a
    // tela afirmar um estado que não existe.
    await waitFor(() =>
      expect(screen.getByTestId("papel-e3")).toHaveTextContent("This is where the client closes"),
    );
    // E releu o servidor: reenviar sobre um funil que mudou é o que o 409 pede
    // para evitar.
    await waitFor(() => expect(leiturasDoFunil()).toHaveLength(2));
  });

  it("recusa de NOME não oferece o mapeamento do assistente", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.get).mockResolvedValue({ data: estado({ won: "e3" }) });
    vi.mocked(apiClient.patch).mockRejectedValue(
      new ApiError(422, "unprocessable_entity", undefined, "r", "A stage named «Cancelado» already exists in this pipeline. Choose another name."),
    );
    montar();
    const campo = await screen.findByTestId("nome-e3");
    await user.clear(campo);
    await user.type(campo, "Canceled");
    await user.tab();

    const aviso = await screen.findByTestId("etapa-erro-e3");
    expect(aviso).toHaveTextContent("Choose another name");
    expect(within(aviso).queryByRole("link")).toBeNull();
  });

  it("etapa que representa um passo do assistente oferece o caminho para desfazer o vínculo", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: estado({ won: "e3" }) });
    montar();
    const linha = await screen.findByTestId("passo-de-e3");
    expect(linha).toHaveTextContent("The assistant uses this stage to «Won».");
    expect(within(linha).getByRole("link")).toHaveAttribute("href", `#mapeamento-${PIPE}`);
  });
});

describe("StagesSection — arquivar", () => {
  it("pede confirmação antes de tirar a coluna do quadro", async () => {
    const user = userEvent.setup();
    montar();
    await screen.findByTestId("nome-e1");

    await user.click(screen.getByTestId("arquivar-e1"));
    // Nada foi enviado só por clicar em «Arquivar»: uma coluna some do quadro
    // sem tela para desfazer.
    expect(apiClient.delete).not.toHaveBeenCalled();
    const painel = await screen.findByTestId("arquivar-painel-e1");
    expect(painel).toHaveTextContent("The column leaves the board and stops receiving new deals.");
    // Honestidade: não existe tela que desarquive. Dizer isso ANTES é a
    // diferença entre uma escolha e uma armadilha.
    expect(painel).toHaveTextContent("there's no way to bring the column back from here");

    vi.mocked(apiClient.delete).mockResolvedValue({ data: { etapas: [] } });
    await user.click(screen.getByTestId("arquivar-confirmar-e1"));
    await waitFor(() => expect(apiClient.delete).toHaveBeenCalledTimes(1));
    expect(vi.mocked(apiClient.delete).mock.calls[0]![0]).toBe(
      `/api/v1/pipelines/${PIPE}/stages/e1`,
    );
  });

  it("com negócios: pergunta o destino com a CONTAGEM do servidor e não deixa arquivar sem ele", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.delete).mockRejectedValueOnce(
      new ApiError(
        422,
        "unprocessable_entity",
        { negocios: 38, precisa_destino: true },
        "r",
        "The stage «Carrinho abandonado» has 38 negócios. Choose which stage they go to before archiving it.",
      ),
    );
    montar();
    await screen.findByTestId("nome-e1");

    await user.click(screen.getByTestId("arquivar-e1"));
    await user.click(screen.getByTestId("arquivar-confirmar-e1"));

    expect(await screen.findByTestId("arquivar-pergunta-e1")).toHaveTextContent(
      "38 deals are at this stage. Where do they go?",
    );
    // ⭐ Sem destino escolhido, arquivar NÃO é oferecido: perder o rastro de 38
    // negócios não pode ser um clique de distância.
    expect(screen.getByTestId("arquivar-confirmar-e1")).toBeDisabled();

    // ⭐ E o destino nunca inclui fechamento nem perda: mandar os negócios para
    // «Pago» os daria por vendidos, com data de fechamento.
    expect(await opcoesNaTela(user, "destino-e1")).toEqual(["Aguardando pagamento"]);
    await user.click(await screen.findByRole("option", { name: "Aguardando pagamento" }));

    vi.mocked(apiClient.delete).mockResolvedValue({ data: { etapas: [] } });
    await waitFor(() => expect(screen.getByTestId("arquivar-confirmar-e1")).toBeEnabled());
    await user.click(screen.getByTestId("arquivar-confirmar-e1"));

    await waitFor(() => expect(apiClient.delete).toHaveBeenCalledTimes(2));
    expect(vi.mocked(apiClient.delete).mock.calls[1]![0]).toBe(
      `/api/v1/pipelines/${PIPE}/stages/e1?destino=e2`,
    );
  });

  it("com negócios e SEM destino possível: diz o beco em vez de oferecer um seletor vazio", async () => {
    const user = userEvent.setup();
    const soDesfecho: EtapaDoFunil[] = [ETAPAS[0]!, ETAPAS[2]!, ETAPAS[3]!];
    vi.mocked(apiClient.get).mockResolvedValue({ data: estado({}, soDesfecho) });
    vi.mocked(apiClient.delete).mockRejectedValue(
      new ApiError(422, "unprocessable_entity", { negocios: 4, precisa_destino: true }, "r", "…tem 4 negócios…"),
    );
    montar();
    await screen.findByTestId("nome-e1");

    await user.click(screen.getByTestId("arquivar-e1"));
    await user.click(screen.getByTestId("arquivar-confirmar-e1"));

    expect(await screen.findByTestId("arquivar-sem-destino-e1")).toHaveTextContent(
      "Create a stage before archiving «Carrinho abandonado»",
    );
    expect(screen.queryByTestId("destino-e1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("arquivar-confirmar-e1")).not.toBeInTheDocument();
  });

  it("arquivar a etapa de fechamento COM negócios: explica, e não pergunta destino nenhum", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.delete).mockRejectedValue(
      new ApiError(
        422,
        "unprocessable_entity",
        { negocios: 12, precisa_destino: false },
        "r",
        "«Pago» is this pipeline's won stage. Mark ANOTHER stage as won before archiving this one — otherwise deals would keep ending up in a column off the board.",
      ),
    );
    montar();
    await screen.findByTestId("nome-e1");

    await user.click(screen.getByTestId("arquivar-e3"));
    await user.click(screen.getByTestId("arquivar-confirmar-e3"));

    expect(await screen.findByTestId("arquivar-erro-e3")).toHaveTextContent(
      "Mark ANOTHER stage as won before archiving this one",
    );
    expect(screen.queryByTestId("destino-e3")).not.toBeInTheDocument();
    expect(screen.queryByTestId("arquivar-pergunta-e3")).not.toBeInTheDocument();
  });

  it("⭐ avisa que arquivar desliga o passo do assistente — citando o passo", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.get).mockResolvedValue({ data: estado({ negotiating: "e2" }) });
    montar();
    await screen.findByTestId("nome-e1");

    await user.click(screen.getByTestId("arquivar-e2"));
    const aviso = await screen.findByTestId("arquivar-perde-passo-e2");
    expect(aviso).toHaveTextContent("This is the stage the assistant uses to «In negotiation»");
    expect(aviso).toHaveTextContent("stops moving the card at that step");
    expect(within(aviso).getByRole("link")).toHaveAttribute("href", `#mapeamento-${PIPE}`);
  });

  it("etapa sem vínculo com o assistente não ganha aviso que não se aplica", async () => {
    const user = userEvent.setup();
    montar();
    await screen.findByTestId("nome-e1");
    await user.click(screen.getByTestId("arquivar-e1"));
    await screen.findByTestId("arquivar-painel-e1");
    expect(screen.queryByTestId("arquivar-perde-passo-e1")).not.toBeInTheDocument();
  });

  it("com UM negócio a frase não vira «1 negócios estão»", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.delete).mockRejectedValue(
      new ApiError(422, "unprocessable_entity", { negocios: 1, precisa_destino: true }, "r", "…tem 1 negócio…"),
    );
    montar();
    await screen.findByTestId("nome-e1");

    await user.click(screen.getByTestId("arquivar-e1"));
    await user.click(screen.getByTestId("arquivar-confirmar-e1"));
    const pergunta = await screen.findByTestId("arquivar-pergunta-e1");
    expect(pergunta).toHaveTextContent("1 deal is at this stage. Where does it go?");
    expect(pergunta).not.toHaveTextContent("1 negócios");
  });

  it("recusa que NÃO pede destino chega inteira, mesmo com negócios na etapa", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.delete).mockRejectedValue(
      new ApiError(
        409,
        "state_conflict",
        { negocios: 7, precisa_destino: false },
        "r",
        "«Carrinho abandonado» mudou de papel neste funil enquanto você editava.",
      ),
    );
    montar();
    await screen.findByTestId("nome-e1");

    await user.click(screen.getByTestId("arquivar-e1"));
    await user.click(screen.getByTestId("arquivar-confirmar-e1"));
    expect(await screen.findByTestId("arquivar-erro-e1")).toHaveTextContent("mudou de papel");
    expect(screen.queryByTestId("arquivar-pergunta-e1")).not.toBeInTheDocument();
  });

  it("erro 500 não vaza texto do Postgres para o dono da clínica", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.delete).mockRejectedValue(
      new ApiError(
        500,
        "internal_error",
        undefined,
        "r",
        'update on table "crm_leads" violates foreign key constraint',
      ),
    );
    montar();
    await screen.findByTestId("nome-e1");

    await user.click(screen.getByTestId("arquivar-e1"));
    await user.click(screen.getByTestId("arquivar-confirmar-e1"));

    const aviso = await screen.findByTestId("arquivar-erro-e1");
    expect(aviso).not.toHaveTextContent("violates");
    expect(aviso).not.toHaveTextContent("crm_leads");
    expect(aviso).toHaveTextContent("Couldn't save right now.");
  });
});

describe("StagesSection — a etapa que avisa na Central (migration 0440)", () => {
  it("a chave vem desligada e ligá-la manda só `avisar_na_central: true` para AQUELA etapa", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.patch).mockResolvedValue({ data: { etapas: [] } });
    montar();
    const chave = await screen.findByTestId("avisar-e2");
    expect(chave).toHaveAttribute("aria-checked", "false");
    // Rótulo com o NOME da etapa: num funil de doze colunas, "Avisar" sozinho
    // não diz qual chave é qual para quem usa leitor de tela.
    expect(chave).toHaveAccessibleName(/«Aguardando pagamento»/);

    await user.click(chave);
    await waitFor(() => expect(apiClient.patch).toHaveBeenCalledTimes(1));
    expect(vi.mocked(apiClient.patch).mock.calls[0]![0]).toContain(`/stages/e2`);
    expect(vi.mocked(apiClient.patch).mock.calls[0]![1]).toEqual({ avisar_na_central: true });
  });

  it("a etapa marcada no servidor aparece ligada, e desligar manda `false`", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.get).mockResolvedValue({
      data: estado({}, ETAPAS.map((e) => (e.id === "e2" ? { ...e, avisar_na_central: true } : e))),
    });
    vi.mocked(apiClient.patch).mockResolvedValue({ data: { etapas: [] } });
    montar();
    const chave = await screen.findByTestId("avisar-e2");
    expect(chave).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("avisar-e1")).toHaveAttribute("aria-checked", "false");

    await user.click(chave);
    await waitFor(() => expect(apiClient.patch).toHaveBeenCalledTimes(1));
    expect(vi.mocked(apiClient.patch).mock.calls[0]![1]).toEqual({ avisar_na_central: false });
  });
});

describe("StagesSection — a janela de esfriando, em dias e horas (#1532)", () => {
  /** A primeira etapa, já com uma janela gravada (ou sem nenhuma). */
  function comJanela(horas: number | null) {
    const etapas = ETAPAS.map((e) => (e.id === "e1" ? { ...e, expected_duration_hours: horas } : e));
    vi.mocked(apiClient.get).mockResolvedValue({ data: estado({}, etapas) });
  }

  it("2 dias e 6 horas vão como 54 horas, num PATCH só — passar de um campo ao outro não grava", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.patch).mockResolvedValue({ data: { etapas: [] } });
    comJanela(null);
    montar();
    const dias = await screen.findByTestId("janela-dias-e1");

    await user.click(dias);
    await user.type(dias, "2");
    await user.tab();
    // O foco foi para as horas do MESMO par: gravar aqui mandaria 48 h, um valor que ninguém digitou.
    expect(screen.getByTestId("janela-horas-e1")).toHaveFocus();
    expect(apiClient.patch).not.toHaveBeenCalled();

    await user.type(screen.getByTestId("janela-horas-e1"), "6");
    await user.tab();
    await waitFor(() => expect(apiClient.patch).toHaveBeenCalledTimes(1));
    expect(vi.mocked(apiClient.patch).mock.calls[0]).toEqual([
      `/api/v1/pipelines/${PIPE}/stages/e1`,
      { expected_duration_hours: 54 },
    ]);
  });

  it("esvaziar os dois campos de uma janela gravada manda null — a etapa volta ao padrão", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.patch).mockResolvedValue({ data: { etapas: [] } });
    comJanela(48);
    montar();
    const dias = await screen.findByTestId("janela-dias-e1");
    expect(dias).toHaveValue(2);

    await user.clear(dias);
    await user.tab();
    await user.clear(screen.getByTestId("janela-horas-e1"));
    await user.tab();
    await waitFor(() => expect(apiClient.patch).toHaveBeenCalledTimes(1));
    expect(vi.mocked(apiClient.patch).mock.calls[0]![1]).toEqual({ expected_duration_hours: null });
  });

  it.each([
    ["0 dias e 0 horas", "0", "0"],
    ["366 dias", "366", ""],
  ])("%s fica fora da régua: não grava e avisa", async (_rotulo, d, h) => {
    const user = userEvent.setup();
    comJanela(null);
    montar();
    const dias = await screen.findByTestId("janela-dias-e1");

    await user.type(dias, d);
    await user.tab();
    if (h) await user.type(screen.getByTestId("janela-horas-e1"), h);
    await user.tab();
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(apiClient.patch).not.toHaveBeenCalled();
    expect(screen.getByTestId("janela-dias-e1")).toHaveValue(null);
  });

  it("Escape desfaz o rascunho e não grava", async () => {
    const user = userEvent.setup();
    comJanela(48);
    montar();
    const dias = await screen.findByTestId("janela-dias-e1");

    await user.clear(dias);
    await user.type(dias, "5");
    await user.keyboard("{Escape}");
    expect(apiClient.patch).not.toHaveBeenCalled();
    expect(screen.getByTestId("janela-dias-e1")).toHaveValue(2);
  });
});

describe("StagesSection — Escape descarta o rascunho do nome e da chance (#2164)", () => {
  it("no nome: Escape desfaz o rascunho e NÃO manda PATCH", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.patch).mockResolvedValue({ data: { etapas: [] } });
    montar();
    const campo = await screen.findByTestId("nome-e1");

    await user.clear(campo);
    await user.type(campo, "Carrinho abandonadoX");
    await user.keyboard("{Escape}");
    // O blur que o Escape dispara roda ANTES do setState do rascunho: sem a
    // marca `descartando`, o confirmar grava "Carrinho abandonadoX".
    expect(apiClient.patch).not.toHaveBeenCalled();
    expect(screen.getByTestId("nome-e1")).toHaveValue("Carrinho abandonado");
  });

  it("na chance: Escape desfaz o rascunho e NÃO manda PATCH", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.patch).mockResolvedValue({ data: { etapas: [] } });
    montar();
    const campo = await screen.findByTestId("probabilidade-e1");

    await user.type(campo, "40");
    await user.keyboard("{Escape}");
    expect(apiClient.patch).not.toHaveBeenCalled();
    expect(screen.getByTestId("probabilidade-e1")).toHaveValue(null);
  });

  it("controle: sem Escape, Enter no nome segue gravando", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.patch).mockResolvedValue({ data: { etapas: [] } });
    montar();
    const campo = await screen.findByTestId("nome-e1");

    await user.clear(campo);
    await user.type(campo, "Primeira consulta{Enter}");
    await waitFor(() => expect(apiClient.patch).toHaveBeenCalledTimes(1));
    expect(vi.mocked(apiClient.patch).mock.calls[0]).toEqual([
      `/api/v1/pipelines/${PIPE}/stages/e1`,
      { name: "Primeira consulta" },
    ]);
  });

  it("controle: sem Escape, sair do campo da chance segue gravando", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.patch).mockResolvedValue({ data: { etapas: [] } });
    montar();
    const campo = await screen.findByTestId("probabilidade-e1");

    await user.type(campo, "40");
    await user.tab();
    await waitFor(() => expect(apiClient.patch).toHaveBeenCalledTimes(1));
    expect(vi.mocked(apiClient.patch).mock.calls[0]).toEqual([
      `/api/v1/pipelines/${PIPE}/stages/e1`,
      { win_probability: 40 },
    ]);
  });

  it("apagar a chance gravada manda null (#2999: só funciona se a leitura trouxer o valor)", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.patch).mockResolvedValue({ data: { etapas: [] } });
    const etapas = ETAPAS.map((e) => (e.id === "e1" ? { ...e, win_probability: 40 } : e));
    vi.mocked(apiClient.get).mockResolvedValue({ data: estado({}, etapas) });
    montar();
    const campo = await screen.findByTestId("probabilidade-e1");
    expect(campo).toHaveValue(40);

    await user.clear(campo);
    await user.tab();
    await waitFor(() => expect(apiClient.patch).toHaveBeenCalledTimes(1));
    expect(vi.mocked(apiClient.patch).mock.calls[0]).toEqual([
      `/api/v1/pipelines/${PIPE}/stages/e1`,
      { win_probability: null },
    ]);
  });
});

describe("taxa histórica por etapa — a contagem ao lado do campo (#1753)", () => {
  const ETAPAS_TAXA: EtapaDoFunil[] = [
    { id: "e1", name: "New", is_won: false, is_lost: false },
    { id: "e2", name: "Proposal", is_won: false, is_lost: false },
    { id: "e5", name: "Sem histórico", is_won: false, is_lost: false },
    { id: "e3", name: "Pago", is_won: true, is_lost: false },
    { id: "e4", name: "Canceled", is_won: false, is_lost: true },
  ];

  const RESPOSTA = {
    inicio: "2025-10-03T12:00:00.000Z",
    fim: "2026-10-03T12:00:00.000Z",
    dias: 365,
    truncado: false,
    minimo_de_casos: 10,
    taxas: [
      { etapa_id: "e1", total: 20, ganhos: 8, percentual: 40, sugestao: 40 },
      { etapa_id: "e2", total: 7, ganhos: 3, percentual: 43, sugestao: null },
      { etapa_id: "e5", total: 0, ganhos: 0, percentual: null, sugestao: null },
    ],
    // #2032 — a etapa ATUAL, que é OUTRA população da `taxas` acima.
    tempo_na_etapa: {
      medida: "etapa atual",
      ancora: "crm_leads.stage_changed_at (created_at de reserva)",
      base: "deals that are in the stage NOW — outside the window of days",
      amostra: 3,
      limite: 1000,
      truncado: false,
      etapas: [
        // Quem está NA etapa: 2 há 216 h (9 dias) — a frase é destes.
        { etapa_id: "e1", quantidade: 2, horas_media: 216, horas_mediana: 216, com_carimbo: 2, sem_carimbo: 0 },
        // Vazia: sem frase, e nunca «0 h».
        { etapa_id: "e2", quantidade: 0, horas_media: null, horas_mediana: null, com_carimbo: 0, sem_carimbo: 0 },
        // Ganho: tem gente, mas a coluna não segura trabalho em curso.
        { etapa_id: "e3", quantidade: 5, horas_media: 10, horas_mediana: 10, com_carimbo: 5, sem_carimbo: 0 },
      ],
    },
  };

  function montarTaxa(resposta: Partial<typeof RESPOSTA> = RESPOSTA) {
    vi.mocked(apiClient.get).mockImplementation((async (rota: string) =>
      rota.includes("/win-rates")
        ? { data: resposta }
        : { data: estado({}, ETAPAS_TAXA) }) as never);
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    return render(
      <QueryClientProvider client={qc}>
        <StagesSection pipelineId={PIPE} ancoraMapeamento={`mapeamento-${PIPE}`} />
      </QueryClientProvider>,
    );
  }

  it("lê a taxa pela rota nova, e não pela leitura do funil", async () => {
    montarTaxa();
    await screen.findByTestId("taxa-e1");
    const urls = vi.mocked(apiClient.get).mock.calls.map(([rota]) => String(rota));
    expect(urls.some((u) => u.includes(`/api/v1/pipelines/${PIPE}/stages/win-rates`))).toBe(true);
  });

  it("mostra G/N na etapa certa, com a origem do número (o período)", async () => {
    montarTaxa();
    const linha = await screen.findByTestId("taxa-e1");
    expect(linha).toHaveTextContent(
      "20 deals closed went through this stage; 8 were won (40%).",
    );
    expect(linha).toHaveTextContent("Period: from 03/10/2025 to 03/10/2026");
    // A etapa certa: a de Proposta (e2) tem a conta DELA, não esta.
    expect(screen.getByTestId("taxa-e2")).toHaveTextContent("7 deals");
    expect(screen.getByTestId("taxa-e2")).not.toHaveTextContent("20 deals");
  });

  it("abaixo da amostra a contagem fica e o convite some", async () => {
    montarTaxa();
    const linha = await screen.findByTestId("taxa-e2");
    expect(linha).toHaveTextContent(
      "7 deals closed went through this stage; 3 were won (43%). Too few cases to suggest.",
    );
    expect(screen.queryByTestId("usar-taxa-e2")).not.toBeInTheDocument();
    expect(screen.getByTestId("usar-taxa-e1")).toBeInTheDocument();
  });

  it("etapa sem histórico diz «sem dados», nunca 0%", async () => {
    montarTaxa();
    const semDados = await screen.findByTestId("taxa-e5");
    expect(semDados).toHaveTextContent(
      "No data in the period — no closed deal went through this stage.",
    );
    expect(semDados).not.toHaveTextContent("0%");
    expect(screen.queryByTestId("usar-taxa-e5")).not.toBeInTheDocument();
  });

  it("leitura truncada avisa que o número é amostra", async () => {
    montarTaxa({ ...RESPOSTA, truncado: true });
    expect(await screen.findByTestId("taxa-e1")).toHaveTextContent(
      "Limited sample: this number covers only part of the period.",
    );
  });

  it("mostra quem está NA etapa agora, com a fonte escrita, e só nas colunas de espera", async () => {
    montarTaxa();
    const linha = await screen.findByTestId("tempo-etapa-e1");
    expect(linha).toHaveTextContent(
      "2 deals in this stage now — median of 216 h since entering (stage_changed_at).",
    );
    // Etapa vazia: sem frase, e nunca «0 h».
    expect(screen.queryByTestId("tempo-etapa-e2")).not.toBeInTheDocument();
    // Ganho/perda não esperam: a coluna não segura trabalho em curso.
    expect(screen.queryByTestId("tempo-etapa-e3")).not.toBeInTheDocument();
    // E nada disso muda a taxa histórica da mesma etapa.
    expect(screen.getByTestId("taxa-e1")).toHaveTextContent("20 deals closed went through");
  });

  it("bloco truncado avisa que cobre só parte dos negócios abertos, sem falar em período", async () => {
    montarTaxa({ ...RESPOSTA, tempo_na_etapa: { ...RESPOSTA.tempo_na_etapa, truncado: true } });
    const linha = await screen.findByTestId("tempo-etapa-e1");
    expect(linha).toHaveTextContent("Limited sample: this figure covers only part of the pipeline's open deals.");
    expect(linha).not.toHaveTextContent("period");
  });

  it("bloco inteiro não fala em amostra limitada", async () => {
    montarTaxa();
    const linha = await screen.findByTestId("tempo-etapa-e1");
    expect(linha).not.toHaveTextContent("Limited sample");
  });

  /** Corpo de uma leitura em cache anterior a este PR: sem o bloco, sem erro. */
  it("sem o bloco tempo_na_etapa a tela segue mostrando a taxa", async () => {
    montarTaxa({ ...RESPOSTA, tempo_na_etapa: undefined });
    await screen.findByTestId("taxa-e1");
    expect(screen.queryByTestId("tempo-etapa-e1")).not.toBeInTheDocument();
  });

  it("ganho e perda não recebem sugestão: lá a chance vale 100 e 0 na regra", async () => {
    montarTaxa();
    await screen.findByTestId("taxa-e1");
    expect(screen.queryByTestId("taxa-e3")).not.toBeInTheDocument();
    expect(screen.queryByTestId("taxa-e4")).not.toBeInTheDocument();
  });

  it("aceitar grava pelo caminho de edição que já existe — e só assim", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.patch).mockResolvedValue({ data: { etapas: [] } });
    montarTaxa();

    // Antes de clicar: nenhum PATCH.
    await screen.findByTestId("taxa-e1");
    expect(apiClient.patch).not.toHaveBeenCalled();

    await user.click(await screen.findByTestId("usar-taxa-e1"));
    await waitFor(() => expect(apiClient.patch).toHaveBeenCalledTimes(1));
    expect(vi.mocked(apiClient.patch).mock.calls[0]).toEqual([
      `/api/v1/pipelines/${PIPE}/stages/e1`,
      { win_probability: 40 },
    ]);
    // A escrita é a MESMA de digitar no campo: uma rota só, sem caminho novo.
    const urls = vi.mocked(apiClient.patch).mock.calls.map(([rota]) => String(rota));
    expect(new Set(urls).size).toBe(1);
  });
});

describe("StagesSection — os fluxos armados na etapa, só leitura (#3603)", () => {
  /** O funil com o campo `fluxos` preenchido etapa por etapa. */
  function comFluxos(porEtapa: Record<string, EtapaDoFunil["fluxos"]>) {
    const etapas = ETAPAS.map((e) => ({ ...e, fluxos: porEtapa[e.id] }));
    vi.mocked(apiClient.get).mockResolvedValue({ data: estado({}, etapas) });
  }

  it("mostra o NOME do fluxo armado na etapa e diz quando não há nenhum", async () => {
    vi.mocked(apiClient.patch).mockResolvedValue({ data: { etapas: [] } });
    comFluxos({ e1: [{ id: "f1", name: "Retomada da proposta", sem_agente: false }], e2: [] });
    montar();

    const linha = await screen.findByTestId("fluxos-de-e1");
    expect(linha).toHaveTextContent("Retomada da proposta");
    // `[]` é afirmação: «não há nenhum». É diferente do campo ausente (abaixo).
    expect(screen.getByTestId("fluxos-de-e2")).toHaveTextContent(
      "No follow-up flow armed on this stage.",
    );
  });

  it("marca o fluxo que nenhum agente com follow-up ligado arma", async () => {
    vi.mocked(apiClient.patch).mockResolvedValue({ data: { etapas: [] } });
    comFluxos({
      e1: [
        { id: "f1", name: "Retomada da proposta", sem_agente: true },
        { id: "f2", name: "Lembrete fixo", sem_agente: false },
      ],
      e2: [],
    });
    montar();

    const linha = await screen.findByTestId("fluxos-de-e1");
    expect(linha).toHaveTextContent(
      "Retomada da proposta (won't fire: no agent with follow-up turned on arms this flow), Lembrete fixo.",
    );
  });

  it("é LEITURA: a linha não traz campo, seletor nem botão", async () => {
    vi.mocked(apiClient.patch).mockResolvedValue({ data: { etapas: [] } });
    comFluxos({ e1: [{ id: "f1", name: "Retomada da proposta", sem_agente: false }], e2: [] });
    montar();

    const linha = await screen.findByTestId("fluxos-de-e1");
    expect(within(linha).queryByRole("textbox")).not.toBeInTheDocument();
    expect(within(linha).queryByRole("combobox")).not.toBeInTheDocument();
    expect(within(linha).queryByRole("button")).not.toBeInTheDocument();
    expect(within(linha).queryByRole("checkbox")).not.toBeInTheDocument();
    // Renderizar não fala com rota de escrita nenhuma.
    expect(apiClient.patch).not.toHaveBeenCalled();
    expect(apiClient.post).not.toHaveBeenCalled();
    expect(apiClient.put).not.toHaveBeenCalled();
    expect(apiClient.delete).not.toHaveBeenCalled();
  });

  it("sem o campo, a tela não diz nem «tem» nem «não tem»", async () => {
    vi.mocked(apiClient.patch).mockResolvedValue({ data: { etapas: [] } });
    vi.mocked(apiClient.get).mockResolvedValue({ data: estado() });
    montar();

    await screen.findByTestId("nome-e1");
    expect(screen.queryByTestId("fluxos-de-e1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("fluxos-de-e2")).not.toBeInTheDocument();
  });
});
