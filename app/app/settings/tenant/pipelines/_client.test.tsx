import { beforeEach, describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { customFieldSchema } from "@/lib/schemas/settings";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));
vi.mock("@/app/actions/settings/updatePipelineConfig", () => ({
  updatePipelineConfig: vi.fn(async () => ({ ok: true })),
}));
// As duas seções irmãs falam com a API; este arquivo é sobre os CAMPOS.
vi.mock("./_stages", () => ({
  StagesSection: () => null,
  ancoraDasEtapas: () => "etapas",
}));
vi.mock("./_mapping", () => ({
  AgentMappingSection: () => null,
  ancoraDoMapeamento: () => "mapeamento",
}));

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

import { updatePipelineConfig } from "@/app/actions/settings/updatePipelineConfig";
import { importarOpcoesCsv } from "@/lib/leads/campos-pesquisaveis";
import { ROTULOS_DO_TIPO } from "@/lib/schemas/rotulos-do-campo";
import { NAV_DESTINATIONS } from "@/lib/navigation/registry";
import {
  PipelinesClient,
  TIPOS_DE_CAMPO,
  tipoTemOpcoes,
  type EtapaDoFunil,
  type PipelineRow,
} from "./_client";

function abrirEditores(): void {
  const botoes = screen.queryAllByRole("button", {
    name: /Edit this pipeline's vocabulary and fields/i,
  });
  for (const botao of botoes) fireEvent.click(botao);
}

/** Abre a lista de opções do campo `posicao` (1-based) do n-ésimo funil. */
function abrirOpcoes(posicao: number, qualFunil = 0): void {
  fireEvent.click(screen.getAllByTestId(`abrir-opcoes-${posicao}`)[qualFunil]!);
}

function listaLonga(prefixo: string, quantas: number) {
  return Array.from({ length: quantas }, (_, i) => ({
    value: `${prefixo}-${i}`,
    label: `${prefixo} ${i}`,
    aliases: [`${prefixo}${i}`],
  }));
}

/** O caso de controle: listas longas e os MESMOS campos em mais de um funil. */
function funilDeViagens(n: number, nome: string): PipelineRow {
  return {
    id: `00000000-0000-4000-8000-00000000000${n}`,
    name: nome,
    slug: `viagens-${n}`,
    vocabulary: null,
    settings: {
      fields: [
        {
          key: "destino",
          label: "Destino",
          type: "searchable_select",
          options: listaLonga("destino", 297),
        },
        {
          key: "hospedagem",
          label: "Hospedagem",
          type: "searchable_select",
          options: listaLonga("hotel", 756),
        },
        { key: "obs", label: "Note", type: "text" },
      ],
    },
  };
}

/** Um funil de clínica: o campo que importa é a lista de procedimentos, e ela é múltipla. */
const FUNIL: PipelineRow = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Tratamentos",
  slug: "tratamentos",
  vocabulary: { lead: "Paciente", deal: "Tratamento", won: "Closed", lost: "Lost" },
  settings: {
    fields: [
      {
        key: "procedimentos_de_interesse",
        label: "Procedimentos de interesse",
        type: "multiselect",
        options: [
          { value: "clareamento", label: "Clareamento Dental" },
          { value: "implantes", label: "Implantes" },
        ],
      },
    ],
  },
};

describe("tipos de campo que a tela do funil oferece", () => {
  it("oferece TODO tipo que o schema aceita — lista menor deixa campo salvo sem seletor", () => {
    const doSchema = [...customFieldSchema.shape.type.options].sort();
    const daTela = [...TIPOS_DE_CAMPO].sort();
    expect(daTela).toEqual(doSchema);
  });

  it("mostra as opções para toda lista fechada, não só para `select`", () => {
    expect(tipoTemOpcoes("select")).toBe(true);
    expect(tipoTemOpcoes("multiselect")).toBe(true);
    // Um tipo de texto livre não tem lista para editar.
    expect(tipoTemOpcoes("text")).toBe(false);
    expect(tipoTemOpcoes("date")).toBe(false);
  });
});

describe("rótulos dos tipos de campo (#3037)", () => {
  it("o mapa cobre TODO tipo do schema, e nenhum rótulo é o nome técnico", () => {
    const doSchema = [...customFieldSchema.shape.type.options].sort();
    expect(Object.keys(ROTULOS_DO_TIPO).sort()).toEqual(doSchema);

    for (const tipo of doSchema) {
      const rotulo = ROTULOS_DO_TIPO[tipo];
      expect(rotulo.trim().length, `rótulo vazio para ${tipo}`).toBeGreaterThan(0);
      expect(rotulo, `${tipo} continua com nome técnico`).not.toBe(tipo);
    }
  });

  it("o gatilho mostra o RÓTULO — inclusive os dois que se confundiam", () => {
    const FUNIL_DE_TIPOS: PipelineRow = {
      id: "44444444-4444-4444-8444-444444444444",
      name: "Tipos",
      slug: "tipos",
      vocabulary: null,
      settings: {
        fields: [
          { key: "um", label: "Um", type: "select" },
          { key: "varios", label: "Vários", type: "multiselect" },
          { key: "busca", label: "Search", type: "searchable_select" },
          { key: "curto", label: "Curto", type: "text" },
        ],
      },
    };
    render(<PipelinesClient pipelines={[FUNIL_DE_TIPOS]} podeEditarConfig />);
    abrirEditores();

    expect(screen.getByLabelText(/Field type 1/i).textContent?.trim()).toBe(
      "Single-choice list",
    );
    expect(screen.getByLabelText(/Field type 2/i).textContent?.trim()).toBe(
      "Multiple-choice list",
    );
    expect(screen.getByLabelText(/Field type 3/i).textContent?.trim()).toBe("Searchable list");
    expect(screen.getByLabelText(/Field type 4/i).textContent?.trim()).toBe("Short text");
  });
});

describe("a coluna do tipo não corta o rótulo (#3099)", () => {
  it("declara 13rem para a coluna, e não os 8rem que cortavam", () => {
    render(<PipelinesClient pipelines={[FUNIL]} podeEditarConfig />);
    abrirEditores();

    const linha = screen.getByLabelText(/Field type 1/i).closest("div");
    expect(linha?.className).toContain("lg:grid-cols-[1fr_1fr_13rem_auto]");
    expect(linha?.className).not.toContain("8rem");
  });

  it("só divide a linha em colunas a partir de lg — em md, Chave e Rótulo ficavam com 46 px", () => {
    // Medido pela tela a 768 px com a barra lateral aberta: com `md:`, a coluna de
    // 13rem sobrava ~46 px para cada input. Abaixo de 1024 px os campos empilham.
    render(<PipelinesClient pipelines={[FUNIL]} podeEditarConfig />);
    abrirEditores();

    const linha = screen.getByLabelText(/Field type 1/i).closest("div");
    expect(linha?.className).not.toMatch(/(^|\s)md:grid-cols-/);
    // Um bloco com `md:col-span-4` cria 4 colunas implícitas em md e espreme a linha
    // do mesmo jeito — medido: 43 px a 768 só com o template trocado.
    expect(linha?.querySelector('[class*="md:col-span"]')).toBeNull();
    expect(linha?.querySelector('[class*="lg:col-span-4"]')).not.toBeNull();
  });

  it("o gatilho carrega o rótulo INTEIRO no title", () => {
    render(<PipelinesClient pipelines={[FUNIL]} podeEditarConfig />);
    abrirEditores();

    expect(screen.getByLabelText(/Field type 1/i).getAttribute("title")).toBe(
      "Multiple-choice list",
    );
  });
});

describe("um campo multiselect já gravado", () => {
  it("abre com o tipo à mostra, e não com o seletor em branco", () => {
    render(<PipelinesClient pipelines={[FUNIL]} podeEditarConfig />);
    abrirEditores();

    const seletor = screen.getByLabelText(/Field type 1/i);
    // O texto do gatilho do Radix é o RÓTULO do item casado (issue #3037).
    // Vazio = nenhum `SelectItem` bateu com o `value`, que é o defeito antigo.
    expect(seletor.textContent?.trim()).toBe("Multiple-choice list");
  });

  it("deixa editar as opções — sem isso o campo fica só de leitura", () => {
    render(<PipelinesClient pipelines={[FUNIL]} podeEditarConfig />);
    abrirEditores();
    abrirOpcoes(1);

    const opcoes = screen.getByLabelText(/Field options 1/i);
    expect(opcoes).toHaveValue("Clareamento Dental, Implantes");
  });
});

const FUNIL_SEM_OPCOES: PipelineRow = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Sales",
  slug: "vendas",
  vocabulary: null,
  settings: {
    fields: [{ key: "dor", label: "Dor", type: "select" }],
  },
};

function digitar(input: HTMLInputElement, texto: string): void {
  for (const tecla of texto) {
    fireEvent.change(input, { target: { value: input.value + tecla } });
  }
}

describe("o input de opções de um campo de lista fechada", () => {
  it("não apaga a vírgula recém-digitada — sem ela não há como criar a segunda opção", () => {
    render(<PipelinesClient pipelines={[FUNIL_SEM_OPCOES]} podeEditarConfig />);
    abrirEditores();
    abrirOpcoes(1);

    const opcoes = screen.getByLabelText(/Field options 1/i) as HTMLInputElement;
    digitar(opcoes, "Dor,");

    expect(opcoes).toHaveValue("Dor, ");
  });

  it("mantém o separador entre TODAS as opções ao digitar a lista tecla a tecla", () => {
    render(<PipelinesClient pipelines={[FUNIL_SEM_OPCOES]} podeEditarConfig />);
    abrirEditores();
    abrirOpcoes(1);

    const opcoes = screen.getByLabelText(/Field options 1/i) as HTMLInputElement;
    digitar(opcoes, "Dor, Orçamento, Prazo");

    // Com o filtro de vazio no `onChange`, isto sairia "DorOrçamentoPrazo":
    // as vírgulas desaparecem e as palavras colam.
    expect(opcoes).toHaveValue("Dor, Orçamento, Prazo");
  });

  it("não apaga o espaço DENTRO de uma opção de duas palavras ao digitar", () => {
    render(<PipelinesClient pipelines={[FUNIL_SEM_OPCOES]} podeEditarConfig />);
    abrirEditores();
    abrirOpcoes(1);

    const opcoes = screen.getByLabelText(/Field options 1/i) as HTMLInputElement;
    digitar(opcoes, "Clareamento Dental, Implantes");

    // Mesma classe da vírgula: aparar o FIM do item a cada tecla apaga o espaço
    // recém-digitado, e a palavra seguinte cola ("ClareamentoDental").
    expect(opcoes).toHaveValue("Clareamento Dental, Implantes");
  });

  it("grava a lista inteira e descarta só o vazio do fim", async () => {
    vi.mocked(updatePipelineConfig).mockClear();
    render(<PipelinesClient pipelines={[FUNIL_SEM_OPCOES]} podeEditarConfig />);
    abrirEditores();
    abrirOpcoes(1);

    const opcoes = screen.getByLabelText(/Field options 1/i) as HTMLInputElement;
    // A vírgula final deixa um terceiro item vazio, que o input agora preserva.
    digitar(opcoes, "Dor, Orçamento,");
    fireEvent.click(screen.getByRole("button", { name: /Save vocabulary and fields/i }));

    // O save roda dentro de `startTransition`; o mock resolve num microtask.
    await vi.waitFor(() => expect(updatePipelineConfig).toHaveBeenCalledTimes(1));

    const patch = vi.mocked(updatePipelineConfig).mock.calls[0]?.[1];
    expect(patch?.fields?.[0]?.options?.map((o) => o.label)).toEqual(["Dor", "Budget"]);
  });

  it("grava cada opção aparada, com o espaço de dentro e sem o do fim", async () => {
    vi.mocked(updatePipelineConfig).mockClear();
    render(<PipelinesClient pipelines={[FUNIL_SEM_OPCOES]} podeEditarConfig />);
    abrirEditores();
    abrirOpcoes(1);

    const opcoes = screen.getByLabelText(/Field options 1/i) as HTMLInputElement;
    // O espaço antes da vírgula sobrevive à digitação (a pessoa ainda pode
    // estar no meio da palavra); é o salvar que o apara.
    digitar(opcoes, "Clareamento Dental , Implantes ,");
    fireEvent.click(screen.getByRole("button", { name: /Save vocabulary and fields/i }));

    await vi.waitFor(() => expect(updatePipelineConfig).toHaveBeenCalledTimes(1));

    const patch = vi.mocked(updatePipelineConfig).mock.calls[0]?.[1];
    expect(patch?.fields?.[0]?.options).toEqual([
      { value: "Clareamento Dental", label: "Clareamento Dental" },
      { value: "Implantes", label: "Implantes" },
    ]);
  });
});

describe("lista pesquisável: editar as opções à mão depois de importar (#2521)", () => {
  const FUNIL_DESTINO: PipelineRow = {
    id: "33333333-3333-4333-8333-333333333333",
    name: "Viagens",
    slug: "viagens",
    vocabulary: null,
    settings: { fields: [{ key: "destino", label: "Destino", type: "searchable_select" }] },
  };

  it("acrescentar uma opção não troca o `value` nem apaga os apelidos da que veio do CSV", async () => {
    vi.mocked(updatePipelineConfig).mockClear();
    render(<PipelinesClient pipelines={[FUNIL_DESTINO]} podeEditarConfig />);
    abrirEditores();
    abrirOpcoes(1);

    fireEvent.change(screen.getByLabelText(/Import options \(CSV\) 1/i), {
      target: { value: "maceio-al,Maceió (AL),maceio;mcz" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Import field options 1/i }));

    // Rótulo exato: o botão "Importar opções do campo 1" também casaria com a regex.
    const opcoes = screen.getByLabelText("Field options 1") as HTMLInputElement;
    expect(opcoes).toHaveValue("Maceió (AL)");
    // Cada tecla reconstrói a lista a partir dos rótulos: é aqui que `maceio-al`
    // virava `Maceió (AL)` e os apelidos sumiam.
    digitar(opcoes, ", Recife");
    fireEvent.click(screen.getByRole("button", { name: /Save vocabulary and fields/i }));

    await vi.waitFor(() => expect(updatePipelineConfig).toHaveBeenCalledTimes(1));
    const patch = vi.mocked(updatePipelineConfig).mock.calls[0]?.[1];
    expect(patch?.fields?.[0]?.options).toEqual([
      { value: "maceio-al", label: "Maceió (AL)", aliases: ["maceio", "mcz"] },
      { value: "Recife", label: "Recife" },
    ]);
  });
});

describe("editor de obrigatorio_em do funil (#1536)", () => {
  const ETAPA_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const ETAPA_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const FUNIL_MARCADO_ID = "33333333-3333-4333-8333-333333333333";
  const ETAPAS: Record<string, EtapaDoFunil[]> = {
    [FUNIL.id]: [
      { id: ETAPA_A, name: "Avaliação", is_archived: false },
      { id: ETAPA_B, name: "Proposta (antiga)", is_archived: true },
    ],
    [FUNIL_MARCADO_ID]: [
      { id: ETAPA_A, name: "Avaliação", is_archived: false },
      { id: ETAPA_B, name: "Proposta (antiga)", is_archived: true },
    ],
  };
  /** Um campo JÁ marcado no settings — o estado de quem abre para desligar. */
  const FUNIL_MARCADO: PipelineRow = {
    id: FUNIL_MARCADO_ID,
    name: "Sales",
    slug: "vendas-marcado",
    vocabulary: null,
    settings: {
      fields: [
        {
          key: "dor",
          label: "Dor",
          type: "text",
          obrigatorio_em: { etapas: [ETAPA_A], ao_perder: true },
        },
      ],
    },
  };

  const tela = (p: PipelineRow) => {
    render(<PipelinesClient pipelines={[p]} etapas={ETAPAS} podeEditarConfig />);
    abrirEditores();
  };
  const patchSalvo = () => vi.mocked(updatePipelineConfig).mock.calls.at(-1)![1];

  beforeEach(() => vi.mocked(updatePipelineConfig).mockClear());

  it("oferece as etapas do funil + ao ganhar + ao perder, e nada vem marcado", () => {
    tela(FUNIL);

    expect(
      screen.getByLabelText("Exigir em Avaliação — Procedimentos de interesse"),
    ).not.toBeChecked();
    expect(
      screen.getByLabelText("Exigir em Proposta (antiga) — Procedimentos de interesse"),
    ).not.toBeChecked();
    expect(screen.getByLabelText("Ao ganhar — Procedimentos de interesse")).not.toBeChecked();
    expect(screen.getByLabelText("Ao perder — Procedimentos de interesse")).not.toBeChecked();
  });

  it("a marca vira `obrigatorio_em` no patch da porta única de escrita", () => {
    tela(FUNIL);

    fireEvent.click(screen.getByLabelText("Exigir em Avaliação — Procedimentos de interesse"));
    fireEvent.click(screen.getByLabelText("Ao ganhar — Procedimentos de interesse"));
    fireEvent.click(screen.getByRole("button", { name: "Save vocabulary and fields" }));

    expect(updatePipelineConfig).toHaveBeenCalledTimes(1);
    expect(patchSalvo().fields?.[0]?.obrigatorio_em).toEqual({
      etapas: [ETAPA_A],
      ao_ganhar: true,
    });
  });

  it("desmarcar tudo apaga a chave — o funil volta ao comportamento de antes", () => {
    tela(FUNIL_MARCADO);
    expect(screen.getByLabelText("Exigir em Avaliação — Dor")).toBeChecked();
    expect(screen.getByLabelText("Ao perder — Dor")).toBeChecked();

    fireEvent.click(screen.getByLabelText("Exigir em Avaliação — Dor"));
    fireEvent.click(screen.getByLabelText("Ao perder — Dor"));
    fireEvent.click(screen.getByRole("button", { name: "Save vocabulary and fields" }));

    expect(patchSalvo().fields?.[0]).not.toHaveProperty("obrigatorio_em");
  });

  it("a etapa ARQUIVADA fica visível e marcável — o que alguém já marcou não some", () => {
    tela(FUNIL_MARCADO);
    // A regra gravada aponta para ETAPA_A; ETAPA_B (arquivada) também aparece.
    const antiga = screen.getByLabelText("Exigir em Proposta (antiga) — Dor");
    expect(antiga).toBeInTheDocument();
    // O rótulo da coluna morta vem da própria lista, marcada — some da tela só
    // quando some do settings, nunca por baixo de quem a marcou.
    expect(antiga.closest("label")?.textContent).toContain("arquivada");
  });
});

describe("retomada de negócio encerrado (#1538)", () => {
  beforeEach(() => vi.mocked(updatePipelineConfig).mockClear());
  const salvar = () =>
    fireEvent.click(screen.getByRole("button", { name: "Save vocabulary and fields" }));

  it("nasce desligada e ligar grava `reabertura: novo_negocio` na porta única de escrita", () => {
    render(<PipelinesClient pipelines={[FUNIL]} etapas={{}} podeEditarConfig />);
    abrirEditores();
    const caixa = screen.getByLabelText("A closed deal that comes back opens a new deal");
    expect(caixa).not.toBeChecked();

    fireEvent.click(caixa);
    salvar();

    expect(vi.mocked(updatePipelineConfig).mock.calls.at(-1)![1].reabertura).toBe("novo_negocio");
  });

  it("funil já ligado abre marcado, e desligar volta a `mesmo_registro`", () => {
    const ligado: PipelineRow = {
      ...FUNIL,
      settings: { ...FUNIL.settings, reabertura: "novo_negocio" },
    };
    render(<PipelinesClient pipelines={[ligado]} etapas={{}} podeEditarConfig />);
    abrirEditores();
    const caixa = screen.getByLabelText("A closed deal that comes back opens a new deal");
    expect(caixa).toBeChecked();

    fireEvent.click(caixa);
    salvar();

    expect(vi.mocked(updatePipelineConfig).mock.calls.at(-1)![1].reabertura).toBe("mesmo_registro");
  });
});

describe("comanda do ganho (#1477)", () => {
  beforeEach(() => vi.mocked(updatePipelineConfig).mockClear());
  const salvar = () =>
    fireEvent.click(screen.getByRole("button", { name: "Save vocabulary and fields" }));
  const ROTULO = "Open a service order when a deal is won in this pipeline";

  it("nasce desligada e ligar grava `comanda_no_ganho: true` na porta única de escrita", () => {
    render(<PipelinesClient pipelines={[FUNIL]} etapas={{}} podeEditarConfig comandaDisponivel />);
    abrirEditores();
    const caixa = screen.getByLabelText(ROTULO);
    expect(caixa).not.toBeChecked();

    fireEvent.click(caixa);
    salvar();

    expect(vi.mocked(updatePipelineConfig).mock.calls.at(-1)![1].comanda_no_ganho).toBe(true);
  });

  it("funil já ligado abre marcado, e desligar grava `false`", () => {
    const ligado: PipelineRow = {
      ...FUNIL,
      settings: { ...FUNIL.settings, comanda_no_ganho: true },
    };
    render(<PipelinesClient pipelines={[ligado]} etapas={{}} podeEditarConfig comandaDisponivel />);
    abrirEditores();
    const caixa = screen.getByLabelText(ROTULO);
    expect(caixa).toBeChecked();

    fireEvent.click(caixa);
    salvar();

    expect(vi.mocked(updatePipelineConfig).mock.calls.at(-1)![1].comanda_no_ganho).toBe(false);
  });

  it("sem o módulo financeiro (#1907) o interruptor some, e salvar não mexe no valor gravado", () => {
    const ligado: PipelineRow = {
      ...FUNIL,
      settings: { ...FUNIL.settings, comanda_no_ganho: true },
    };
    render(<PipelinesClient pipelines={[ligado]} etapas={{}} podeEditarConfig />);
    abrirEditores();
    expect(screen.queryByLabelText(ROTULO)).toBeNull();

    salvar();

    expect(vi.mocked(updatePipelineConfig).mock.calls.at(-1)![1].comanda_no_ganho).toBe(true);
  });
});

describe("escreveMostrarQuando — o item 'ainda não escolhi' não vira valor", () => {
  it("escolher o item vazio do seletor de valor deixa a condição meio montada, e ela não grava", async () => {
    const { escreveMostrarQuando, normalizaMostrarQuando, SEM_VALOR_DA_CONDICAO } =
      await import("./_client");
    const meio = escreveMostrarQuando(
      { campo: "tipo", operador: "igual", valor: "Other" },
      { valor: SEM_VALOR_DA_CONDICAO },
    );
    expect(meio).toEqual({ campo: "tipo", operador: "igual" });
    expect(normalizaMostrarQuando(meio)).toBeUndefined();
  });
});

describe("mais de uma condição no 'mostrar quando' (#4041)", () => {
  const AEREO = { campo: "tipo_servico", operador: "contem" as const, valor: "Passagem aérea" };
  const PACOTE = { campo: "tipo_servico", operador: "contem" as const, valor: "Pacote" };

  it("'+ condição' acrescenta a linha em branco e o seletor de campo a preenche", async () => {
    const { adicionaCondicao, escreveCondicaoNoIndice } = await import("./_client");

    const duas = adicionaCondicao(AEREO);
    expect(duas).toEqual({ modo: "qualquer", condicoes: [AEREO, { campo: "" }] });

    const comCampo = escreveCondicaoNoIndice(duas, 1, {
      campo: "tipo_servico",
      operador: "contem",
    });
    expect(comCampo).toEqual({
      modo: "qualquer",
      condicoes: [AEREO, { campo: "tipo_servico", operador: "contem" }],
    });

    const completa = escreveCondicaoNoIndice(comCampo, 1, { valor: "Pacote" });
    expect(completa).toEqual({ modo: "qualquer", condicoes: [AEREO, PACOTE] });
  });

  it("o modo escolhido sobrevive à edição de uma linha", async () => {
    const { escreveCondicaoNoIndice, escreveModoMostrarQuando } = await import("./_client");
    const lista = { modo: "qualquer" as const, condicoes: [AEREO, PACOTE] };
    const todas = escreveModoMostrarQuando(lista, "todas");
    expect(todas).toEqual({ modo: "todas", condicoes: [AEREO, PACOTE] });
    expect(escreveCondicaoNoIndice(todas, 0, { valor: "Pacote" })).toEqual({
      modo: "todas",
      condicoes: [{ ...AEREO, valor: "Pacote" }, PACOTE],
    });
  });

  it("o 'todas' escolhido com uma linha ainda incompleta não volta a ser 'qualquer'", async () => {
    const {
      adicionaCondicao,
      escreveCondicaoNoIndice,
      escreveModoMostrarQuando,
      normalizaMostrarQuando,
      removeCondicaoNoIndice,
    } = await import("./_client");
    const { modoDeclarado } = await import("@/lib/schemas/mostrar-quando");

    const comBranco = escreveModoMostrarQuando(adicionaCondicao(AEREO), "todas");
    expect(modoDeclarado(comBranco)).toBe("todas");

    const preenchida = escreveCondicaoNoIndice(comBranco, 1, {
      campo: "tipo_servico",
      operador: "contem",
    });
    expect(modoDeclarado(preenchida)).toBe("todas");
    const completa = escreveCondicaoNoIndice(preenchida, 1, { valor: "Pacote" });
    expect(completa).toEqual({ modo: "todas", condicoes: [AEREO, PACOTE] });

    // Terceira linha depois do "todas", e o save com ela incompleta.
    const tres = adicionaCondicao(completa);
    expect(modoDeclarado(tres)).toBe("todas");
    expect(normalizaMostrarQuando(tres)).toEqual({ modo: "todas", condicoes: [AEREO, PACOTE] });
    // Remover uma linha COMPLETA enquanto a em branco segue na tela.
    expect(removeCondicaoNoIndice(tres, 0)).toEqual({
      modo: "todas",
      condicoes: [PACOTE, { campo: "", operador: "igual" }],
    });
  });

  it("remover a segunda linha volta ao formato de condição ÚNICA (o JSON de sempre)", async () => {
    const { removeCondicaoNoIndice } = await import("./_client");
    expect(removeCondicaoNoIndice({ modo: "qualquer", condicoes: [AEREO, PACOTE] }, 1)).toEqual(
      AEREO,
    );
    // Remover a última apaga a condição: o campo volta a ser sempre visível.
    expect(removeCondicaoNoIndice(AEREO, 0)).toBeUndefined();
  });

  it("salvar: a linha meio montada sai, as completas ficam, e a condição única volta intacta", async () => {
    const { normalizaMostrarQuando } = await import("./_client");

    // (a) o JSON antigo volta BYTE A BYTE — é o que impede o save de todo funil
    // já configurado de reescrever a condição que estava lá.
    const antiga = { campo: "tipo_servico", contem: "Other" };
    expect(normalizaMostrarQuando(antiga)).toBe(antiga);

    // A linha em branco do "+ condição" não derruba as outras duas.
    const comBranco = {
      modo: "qualquer" as const,
      condicoes: [AEREO, { campo: "" }, PACOTE],
    };
    expect(normalizaMostrarQuando(comBranco)).toEqual({
      modo: "qualquer",
      condicoes: [AEREO, PACOTE],
    });

    // Sobrando uma condição, o que grava é a condição única — não uma lista de um.
    expect(normalizaMostrarQuando({ modo: "todas", condicoes: [AEREO, { campo: "" }] })).toEqual(
      AEREO,
    );

    // Sobrando nenhuma, a chave some (o campo volta a ser sempre visível).
    expect(
      normalizaMostrarQuando({ modo: "qualquer", condicoes: [{ campo: "" }] }),
    ).toBeUndefined();
  });
});

describe("editor: duas condições de mostrar no mesmo campo (#4041)", () => {
  // O mock é compartilhado com os outros blocos deste arquivo: sem limpar, o
  // "chamado uma vez" mede o arquivo inteiro, e não este save.
  beforeEach(() => vi.mocked(updatePipelineConfig).mockClear());

  const CONDICOES = [
    { campo: "tipo_servico", operador: "contem" as const, valor: "Passagem aérea" },
    { campo: "tipo_servico", operador: "contem" as const, valor: "Pacote" },
  ];
  const MOSTRAR = { modo: "qualquer" as const, condicoes: CONDICOES };

  const COM_OU: PipelineRow = {
    id: "77777777-7777-4777-8777-777777777777",
    name: "Viagens",
    slug: "viagens",
    vocabulary: null,
    settings: {
      fields: [
        {
          key: "tipo_servico",
          label: "Tipo de serviço",
          type: "select",
          options: [
            { value: "aereo", label: "Passagem aérea" },
            { value: "pacote", label: "Pacote" },
            { value: "hospedagem", label: "Hospedagem" },
          ],
        },
        {
          key: "localizador",
          label: "Localizador do voo",
          type: "text",
          mostrar_quando: {
            modo: "qualquer",
            condicoes: [
              { campo: "tipo_servico", operador: "contem", valor: "Passagem aérea" },
              { campo: "tipo_servico", operador: "contem", valor: "Pacote" },
            ],
          },
        },
      ],
    },
  };

  it("abre com as duas linhas e o modo, e '+ condição' acrescenta a terceira", () => {
    render(<PipelinesClient pipelines={[COM_OU]} etapas={{}} podeEditarConfig />);
    abrirEditores();

    expect(screen.getByLabelText("Campo da condição Localizador do voo 1")).toBeDefined();
    expect(screen.getByLabelText("Campo da condição Localizador do voo 2")).toBeDefined();
    expect(screen.getByLabelText("Modo da condição Localizador do voo")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /\+ condition/i }));

    expect(screen.getByLabelText("Campo da condição Localizador do voo 3")).toBeDefined();
  });

  it("salvar grava a lista como veio, e não uma condição por campo", async () => {
    render(<PipelinesClient pipelines={[COM_OU]} etapas={{}} podeEditarConfig />);
    abrirEditores();
    fireEvent.click(screen.getByRole("button", { name: /Save vocabulary and fields/i }));

    await vi.waitFor(() => expect(updatePipelineConfig).toHaveBeenCalled());
    await vi.waitFor(() => expect(updatePipelineConfig).toHaveBeenCalledTimes(1));

    const patch = vi.mocked(updatePipelineConfig).mock.calls[0]?.[1] as {
      fields?: Array<{ mostrar_quando?: unknown }>;
    };
    // A lista inteira, com o modo, e não uma condição por campo.
    expect(patch.fields?.[1]?.mostrar_quando).toEqual(MOSTRAR);
  });
});

describe("'Este campo pertence a' só no funil padrão (#2791)", () => {
  const campo = (escopo?: "contato") => ({
    fields: [{ key: "cpf", label: "CPF", type: "text", ...(escopo ? { escopo } : {}) }],
  });
  const funil = (id: string, nome: string, extra: Partial<PipelineRow> = {}): PipelineRow => ({
    id,
    name: nome,
    slug: nome.toLowerCase(),
    vocabulary: null,
    settings: campo(),
    ...extra,
  });
  const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

  it("sem nenhum funil marcado, o padrão é o primeiro — o seletor aparece só nele", () => {
    render(<PipelinesClient pipelines={[funil(A, "Sales"), funil(B, "Pos")]} podeEditarConfig />);
    abrirEditores();
    expect(screen.getAllByLabelText(/Field scope 1/i)).toHaveLength(1);
    expect(screen.getAllByText("This field belongs to:")).toHaveLength(1);
  });

  it("com is_default no segundo, o seletor sai do primeiro e vai para ele", () => {
    const { container } = render(
      <PipelinesClient
        pipelines={[
          funil(A, "Sales", { is_default: false }),
          funil(B, "Pos", { is_default: true }),
        ]}
        podeEditarConfig
      />,
    );
    abrirEditores();
    const cards = container.querySelectorAll("h2");
    expect(cards[0]?.textContent).toBe("Sales");
    expect(screen.getAllByLabelText(/Field scope 1/i)).toHaveLength(1);
    const cardDoPos = cards[1]?.closest("div.space-y-6");
    expect(cardDoPos?.textContent).toContain("This field belongs to:");
  });

  it("num funil secundário, um campo JÁ marcado Contato mantém o seletor para desfazer", () => {
    render(
      <PipelinesClient
        pipelines={[funil(A, "Sales"), funil(B, "Pos", { settings: campo("contato") })]}
        podeEditarConfig
      />,
    );
    abrirEditores();
    expect(screen.getAllByLabelText(/Field scope 1/i)).toHaveLength(2);
  });
});

describe("lista pesquisável: o controle de múltipla escolha no funil (#3182)", () => {
  beforeEach(() => vi.mocked(updatePipelineConfig).mockClear());
  const salvar = () =>
    fireEvent.click(screen.getByRole("button", { name: /Save vocabulary and fields/i }));

  const CAMPO_FORNECEDORES = {
    key: "fornecedores",
    label: "Fornecedores",
    type: "searchable_select" as const,
    options: [{ value: "consolidadora-a", label: "Consolidadora A" }],
  };
  const FUNIL_FORNECEDORES: PipelineRow = {
    id: "55555555-5555-4555-8555-555555555555",
    name: "Fornecedores",
    slug: "fornecedores",
    vocabulary: null,
    settings: { fields: [CAMPO_FORNECEDORES] },
  };

  it("nasce desligado e ligar grava `multiple: true` no patch salvo", () => {
    render(<PipelinesClient pipelines={[FUNIL_FORNECEDORES]} podeEditarConfig />);
    abrirEditores();
    const caixa = screen.getByLabelText(/Allow multiple choices 1/i);
    expect(caixa).not.toBeChecked();

    fireEvent.click(caixa);
    salvar();

    expect(vi.mocked(updatePipelineConfig).mock.calls.at(-1)![1].fields?.[0]?.multiple).toBe(true);
    // O resto do campo (a lista e o `value` canônico) fica como estava.
    expect(vi.mocked(updatePipelineConfig).mock.calls.at(-1)![1].fields?.[0]?.options).toEqual([
      { value: "consolidadora-a", label: "Consolidadora A" },
    ]);
  });

  it("campo JÁ múltiplo abre marcado, e desmarcar apaga a chave", () => {
    const jaMultiplo: PipelineRow = {
      ...FUNIL_FORNECEDORES,
      // O campo JÁ gravado como múltiplo: é o estado de quem abre para desligar.
      settings: { fields: [{ ...CAMPO_FORNECEDORES, multiple: true }] },
    };
    render(<PipelinesClient pipelines={[jaMultiplo]} podeEditarConfig />);
    abrirEditores();
    const caixa = screen.getByLabelText(/Allow multiple choices 1/i);
    expect(caixa).toBeChecked();

    fireEvent.click(caixa);
    salvar();

    expect(vi.mocked(updatePipelineConfig).mock.calls.at(-1)![1].fields?.[0]).not.toHaveProperty(
      "multiple",
    );
  });

  it("o controle é só do `searchable_select` — num `select` comum ele não existe", () => {
    render(<PipelinesClient pipelines={[FUNIL_SEM_OPCOES]} podeEditarConfig />);
    abrirEditores();
    // controle: o editor ABRIU — sem isto o `toBeNull` abaixo passa com a tela fechada.
    expect(screen.getByLabelText(/Field scope 1/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Allow multiple choices 1/i)).toBeNull();
  });
});

describe("o botão de acrescentar campo e a cota do negócio (#3111)", () => {
  function funilCom(negocio: number, contato: number): PipelineRow {
    return {
      ...FUNIL,
      settings: {
        fields: [
          ...Array.from({ length: negocio }, (_, i) => ({
            key: `n${i}`,
            label: `Negócio ${i}`,
            type: "text" as const,
          })),
          ...Array.from({ length: contato }, (_, i) => ({
            key: `c${i}`,
            label: `Contato ${i}`,
            type: "text" as const,
            escopo: "contato" as const,
          })),
        ],
      },
    };
  }

  it("os campos do contato não escondem o botão: 20 do negócio + 30 do contato ainda acrescenta", () => {
    render(<PipelinesClient pipelines={[funilCom(20, 30)]} podeEditarConfig />);
    abrirEditores();
    expect(screen.getByRole("button", { name: /Add field/i })).toBeInTheDocument();
  });

  it("50 campos do negócio escondem o botão, com ou sem contato junto", () => {
    render(<PipelinesClient pipelines={[funilCom(50, 5)]} podeEditarConfig />);
    abrirEditores();
    expect(screen.queryByRole("button", { name: /Add field/i })).toBeNull();
  });
});

describe("Configurações › Funis com listas longas (#3176)", () => {
  const VIAGENS_1 = funilDeViagens(1, "Viagens 1");
  const VIAGENS_2 = funilDeViagens(2, "Viagens 2");
  const telaDeViagens = () =>
    render(<PipelinesClient pipelines={[VIAGENS_1, VIAGENS_2]} podeEditarConfig />);

  const DESTINOS_VAZIO: PipelineRow = {
    id: "55555555-5555-4555-8555-555555555555",
    name: "Destinos",
    slug: "destinos",
    vocabulary: null,
    settings: { fields: [{ key: "destino", label: "Destino", type: "searchable_select" }] },
  };

  it("o editor de um funil só monta quando expandido — a contagem de nós prova", () => {
    const { container } = telaDeViagens();
    const recolhido = container.querySelectorAll("*").length;

    // Recolhido: nem o seletor de tipo dos campos, nem o resumo das listas.
    expect(screen.queryAllByLabelText(/^Field type/)).toHaveLength(0);
    expect(screen.queryAllByTestId(/^resumo-opcoes-/)).toHaveLength(0);

    // Expandir UM funil monta o editor DELE, e só dele.
    fireEvent.click(screen.getByTestId(`abrir-editor-${VIAGENS_1.id}`));
    const aberto = container.querySelectorAll("*").length;
    expect(aberto, `recolhido=${recolhido} aberto=${aberto}`).toBeGreaterThan(recolhido);
    expect(screen.getAllByLabelText(/^Field type 1/)).toHaveLength(1);

    // Recolher ESCONDE o editor sem desmontá-lo: desmontar jogaria fora, sem
    // aviso, o que foi editado e ainda não salvo (caso abaixo).
    fireEvent.click(screen.getByTestId(`abrir-editor-${VIAGENS_1.id}`));
    expect(screen.getByTestId(`area-do-editor-${VIAGENS_1.id}`).hidden).toBe(true);
  });

  it("recolher e reabrir o editor não perde o que foi editado e ainda não salvo", () => {
    telaDeViagens();
    const botao = () => screen.getByTestId(`abrir-editor-${VIAGENS_1.id}`);
    fireEvent.click(botao());
    const rotulo = () => screen.getByLabelText("Field label 1") as HTMLInputElement;
    const original = rotulo().value;
    fireEvent.change(rotulo(), { target: { value: `${original} EDITADO` } });

    fireEvent.click(botao()); // Recolher
    fireEvent.click(botao()); // abrir de novo
    expect(screen.getByTestId(`area-do-editor-${VIAGENS_1.id}`).hidden).toBe(false);
    expect(rotulo().value).toBe(`${original} EDITADO`);
  });

  it("com centenas de opções em mais de um funil, as listas nascem RECOLHIDAS com o resumo", () => {
    const { container } = telaDeViagens();
    abrirEditores();

    // O resumo aparece nos DOIS funis, com a contagem do campo.
    const resumos = screen.getAllByTestId("resumo-opcoes-2");
    expect(resumos).toHaveLength(2);
    for (const resumo of resumos) {
      expect(resumo.textContent).toContain("756 opções");
      expect(resumo.textContent).toContain("Import CSV");
      expect(resumo.textContent).toContain("Export CSV");
    }
    // O primeiro campo do funil (297 opções, com apelido) também vem resumido.
    expect(screen.getAllByTestId("resumo-opcoes-1")[0]?.textContent).toContain("297 opções");

    // E NADA das opções está montado: nem o input de edição da lista, nem a
    // caixa de importação CSV, nem os rótulos das 297+756 opções.
    expect(screen.queryAllByLabelText(/^Field options/)).toHaveLength(0);
    expect(container.querySelectorAll("textarea")).toHaveLength(0);
    expect(container.textContent).not.toContain("hotel 755");
    expect(container.textContent).not.toContain("destino 296");
  });

  it("abrir a lista mostra as opções DAQUELE campo, com busca, e não mais que uma página", () => {
    const { container } = telaDeViagens();
    abrirEditores();
    abrirOpcoes(2); // Hospedagem, do primeiro funil

    // Só a lista do campo que a pessoa abriu: a do outro funil continua fechada.
    const listas = screen.getAllByTestId("lista-opcoes-2");
    expect(listas).toHaveLength(1);
    const lista = listas[0]!;
    expect(lista.querySelectorAll("li")).toHaveLength(20); // uma página, não 756
    expect(lista.textContent).toContain("hotel 0");

    // A BUSCA corta o que é montado: "hotel 700" deixa só a opção que casa.
    const busca = screen.getAllByLabelText("Search options 2")[0]!;
    fireEvent.change(busca, { target: { value: "hotel 700" } });
    expect(lista.querySelectorAll("li")).toHaveLength(1);
    expect(lista.textContent).toContain("hotel 700");

    // Limpar a busca volta para uma página, e a página seguinte só existe quando
    // alguém a pede — nunca as 756 de uma vez.
    fireEvent.change(busca, { target: { value: "" } });
    expect(lista.querySelectorAll("li")).toHaveLength(20);
    fireEvent.click(screen.getAllByTestId("mais-opcoes-2")[0]!);
    expect(lista.querySelectorAll("li")).toHaveLength(40);
    expect(container.querySelectorAll("li").length).toBeLessThan(756);
  });

  it("três funis com listas longas: nenhuma opção montada antes de alguém pedir", () => {
    const { container } = render(
      <PipelinesClient
        pipelines={[funilDeViagens(1, "Um"), funilDeViagens(2, "Dois"), funilDeViagens(3, "Três")]}
        podeEditarConfig
      />,
    );
    expect(container.querySelectorAll("textarea")).toHaveLength(0);
    expect(screen.queryAllByLabelText(/^Field options/)).toHaveLength(0);
    expect(screen.queryAllByTestId(/^lista-opcoes-/)).toHaveLength(0);
  });

  it("exportar CSV sai ao lado do importar, no MESMO dialeto, e o arquivo volta pelo Importar", () => {
    const semObjectURL = (URL as { createObjectURL?: unknown }).createObjectURL;
    (URL as { createObjectURL?: unknown }).createObjectURL = undefined;
    const links: string[] = [];
    const cliqueOriginal = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      links.push(this.getAttribute("href") ?? "");
    };
    try {
      render(<PipelinesClient pipelines={[DESTINOS_VAZIO]} podeEditarConfig />);
      abrirEditores();
      // A lista fechada NÃO oferece importar nem exportar: eles nascem dentro da
      // lista aberta (#3176).
      expect(screen.queryByTestId("exportar-opcoes-1")).toBeNull();
      abrirOpcoes(1);

      fireEvent.change(screen.getByLabelText(/Import options \(CSV\) 1/i), {
        target: { value: "maceio-al,Maceió (AL),maceio;mcz" },
      });
      fireEvent.click(screen.getByRole("button", { name: /Import field options 1/i }));
      fireEvent.click(screen.getByTestId("exportar-opcoes-1"));

      expect(links).toHaveLength(1);
      const csv = decodeURIComponent(links[0]!.replace(/^data:text\/csv;charset=utf-8,/, ""));
      expect(csv).toBe("value,label,apelidos\nmaceio-al,Maceió (AL),maceio;mcz\n");
      // O ciclo fecha: o arquivo exportado reimportado devolve as MESMAS opções,
      // com o `value` canônico e os apelidos que os negócios já usam.
      expect(importarOpcoesCsv([], csv).opcoes).toEqual([
        { value: "maceio-al", label: "Maceió (AL)", aliases: ["maceio", "mcz"] },
      ]);
    } finally {
      (URL as { createObjectURL?: unknown }).createObjectURL = semObjectURL;
      HTMLAnchorElement.prototype.click = cliqueOriginal;
    }
  });
});

describe("organização sem nenhum funil", () => {
  it("manda criar em Funis, com link — e não para quem instalou o sistema", () => {
    render(<PipelinesClient pipelines={[]} podeEditarConfig />);
    const vazio = screen.getByTestId("sem-funil-configuracao");
    expect(vazio.textContent).not.toMatch(/banco|quem instalou/i);
    const funis = NAV_DESTINATIONS.find((d) => d.href === "/app/kanban");
    expect(funis).toBeTruthy();
    const link = screen.getByTestId("link-criar-funil");
    expect(link.getAttribute("href")).toBe(funis!.href);
    expect(link.textContent).toContain(funis!.label);
  });
});

describe("etapa de entrada das conversas do Inbox na tela (#3011)", () => {
  const ETAPA_ABERTA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const OUTRA_ABERTA = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const ETAPA_ARQUIVADA = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const ETAPA_GANHO = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

  const ETAPAS_DE_ENTRADA: Record<string, EtapaDoFunil[]> = {
    [FUNIL.id]: [
      { id: ETAPA_ABERTA, name: "In progress", is_archived: false },
      { id: OUTRA_ABERTA, name: "Proposal", is_archived: false },
      { id: ETAPA_ARQUIVADA, name: "Antiga", is_archived: true },
      { id: ETAPA_GANHO, name: "Closed", is_archived: false, is_won: true },
    ],
  };

  const funilCom = (settings: Record<string, unknown>): PipelineRow => ({
    ...FUNIL,
    settings: { ...FUNIL.settings, ...settings },
  });

  // O editor do funil só monta expandido (#3176): o seletor mora dentro dele.
  // E o seletor só existe no funil de entrada: por padrão, `p` é o padrão.
  const montar = (p: PipelineRow) => {
    const r = render(
      <PipelinesClient
        pipelines={[{ is_default: true, ...p }]}
        etapas={ETAPAS_DE_ENTRADA}
        podeEditarConfig
      />,
    );
    abrirEditores();
    return r;
  };
  const salvar = () =>
    fireEvent.click(screen.getByRole("button", { name: "Save vocabulary and fields" }));
  const patchSalvo = () => vi.mocked(updatePipelineConfig).mock.calls.at(-1)![1];
  const seletor = () => screen.getByLabelText("Entry stage for Inbox conversations");

  beforeEach(() => vi.mocked(updatePipelineConfig).mockClear());

  it("o seletor só aparece no funil que o servidor lê: o padrão e o de clientes, nunca um secundário", () => {
    // `funilDeEntrada` consulta `entrada_do_inbox` só no `is_default` e no
    // `is_client_pipeline`. Num secundário a escolha seria salva e nunca usada.
    const SECUNDARIO: PipelineRow = {
      ...FUNIL,
      id: "44444444-4444-4444-8444-444444444444",
      name: "Pós-venda",
      slug: "pos-venda",
      is_default: false,
    };
    const etapas = { ...ETAPAS_DE_ENTRADA, [SECUNDARIO.id]: ETAPAS_DE_ENTRADA[FUNIL.id]! };
    const rotulo = "Entry stage for Inbox conversations";

    const { unmount } = render(
      <PipelinesClient
        pipelines={[{ ...FUNIL, is_default: true }, SECUNDARIO]}
        etapas={etapas}
        podeEditarConfig
      />,
    );
    abrirEditores();
    expect(screen.getAllByRole("button", { name: /Save vocabulary and fields/i })).toHaveLength(2);
    expect(screen.queryAllByLabelText(rotulo)).toHaveLength(1);
    unmount();

    const { unmount: desmontar } = render(
      <PipelinesClient pipelines={[SECUNDARIO]} etapas={etapas} podeEditarConfig />,
    );
    abrirEditores();
    expect(screen.queryAllByLabelText(rotulo)).toHaveLength(0);
    desmontar();

    render(
      <PipelinesClient
        pipelines={[{ ...SECUNDARIO, is_client_pipeline: true }]}
        etapas={etapas}
        podeEditarConfig
      />,
    );
    abrirEditores();
    expect(screen.queryAllByLabelText(rotulo)).toHaveLength(1);
  });

  it("abre na primeira etapa quando o funil não declara nada, e sem aviso", () => {
    montar(FUNIL);

    expect(seletor().textContent?.trim()).toBe("First pipeline stage (default)");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("o admin ESCOLHE a etapa na tela e a escolha vai no patch do updatePipelineConfig", async () => {
    const user = userEvent.setup();
    montar(FUNIL);

    await user.click(seletor());
    await user.click(await screen.findByRole("option", { name: "In progress" }));
    salvar();

    await vi.waitFor(() => expect(updatePipelineConfig).toHaveBeenCalledTimes(1));
    // A chave só existe aqui porque a TELA a mandou: é este o elo que faltava
    // entre o ajuste do banco e quem configura.
    expect(patchSalvo().entrada_do_inbox).toEqual({ ativa: true, stage_id: ETAPA_ABERTA });
  });

  it("a tela reabre mostrando a escolha feita, e salvar mantém a decisão", async () => {
    montar(funilCom({ entrada_do_inbox: { ativa: true, stage_id: ETAPA_ABERTA } }));

    expect(seletor().textContent?.trim()).toBe("In progress");
    salvar();

    await vi.waitFor(() => expect(updatePipelineConfig).toHaveBeenCalledTimes(1));
    expect(patchSalvo().entrada_do_inbox).toEqual({ ativa: true, stage_id: ETAPA_ABERTA });
  });

  it("não oferece etapa arquivada nem de ganho — a gravação no banco as recusaria", async () => {
    const user = userEvent.setup();
    montar(FUNIL);

    await user.click(seletor());
    expect(await screen.findByRole("option", { name: "In progress" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Old/ })).toBeNull();
    expect(screen.queryByRole("option", { name: /Closed/ })).toBeNull();
  });

  it("funil que nunca declarou nada NÃO ganha a chave morta no patch", async () => {
    montar(FUNIL);

    salvar();

    await vi.waitFor(() => expect(updatePipelineConfig).toHaveBeenCalledTimes(1));
    // O settings de um funil intocado continua idêntico ao de antes do #3011.
    expect(patchSalvo()).not.toHaveProperty("entrada_do_inbox");
  });

  it("desligar GUARDA a etapa escolhida: religar não obriga a escolher de novo", async () => {
    const user = userEvent.setup();
    montar(funilCom({ entrada_do_inbox: { ativa: true, stage_id: ETAPA_ABERTA } }));

    await user.click(seletor());
    await user.click(
      await screen.findByRole("option", { name: "First pipeline stage (default)" }),
    );
    salvar();

    await vi.waitFor(() => expect(updatePipelineConfig).toHaveBeenCalledTimes(1));
    expect(patchSalvo().entrada_do_inbox).toEqual({ ativa: false, stage_id: ETAPA_ABERTA });
  });

  it("etapa que deixou de valer: AVISO visível, e a escolha continua à mostra", () => {
    montar(funilCom({ entrada_do_inbox: { ativa: true, stage_id: ETAPA_ARQUIVADA } }));

    expect(screen.getByRole("alert").textContent).toContain("pipeline's first stage");
    expect(seletor().textContent?.trim()).toBe("Antiga (unavailable)");
  });

  it("etapa apagada (nem aparece na lista) também avisa, como removida", () => {
    montar(
      funilCom({
        entrada_do_inbox: { ativa: true, stage_id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" },
      }),
    );

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(seletor().textContent?.trim()).toBe("Stage removed (unavailable)");
  });

  it("ajuste DESLIGADO com etapa lembrada não avisa — não há queda acontecendo", () => {
    montar(funilCom({ entrada_do_inbox: { ativa: false, stage_id: ETAPA_ABERTA } }));

    expect(screen.queryByRole("alert")).toBeNull();
    expect(seletor().textContent?.trim()).toBe("First pipeline stage (default)");
  });
});

describe("o recorte de encerrados antigos do quadro (#2995)", () => {
  const comRecorte = (settings: Record<string, unknown>): PipelineRow => ({
    id: "55555555-5555-4555-8555-555555555555",
    name: "Orders",
    slug: "pedidos",
    vocabulary: null,
    settings,
  });

  const caixa = () =>
    screen.getByRole("checkbox", { name: /Hide from the board deals closed more than/i });
  const campoDeDias = () =>
    screen.getByLabelText(/Days closed before hiding from the board/i) as HTMLInputElement;
  const salvar = () =>
    fireEvent.click(screen.getByRole("button", { name: /Save vocabulary and fields/i }));

  it("relê o que está salvo: caixa marcada e os dias do settings", () => {
    render(
      <PipelinesClient
        pipelines={[comRecorte({ ocultar_encerrados_dias: 45 })]}
        podeEditarConfig
      />,
    );
    abrirEditores();

    expect(caixa()).toBeChecked();
    expect(campoDeDias()).toHaveValue(45);
  });

  it("funil sem a opção nasce DESMARCADO, com a sugestão no campo", () => {
    render(<PipelinesClient pipelines={[comRecorte({})]} podeEditarConfig />);
    abrirEditores();

    expect(caixa()).not.toBeChecked();
    // A sugestão preenche o campo para ligar/desligar não exigir digitação — e
    // ela NÃO é gravada enquanto a caixa estiver desmarcada (caso abaixo).
    expect(campoDeDias()).toHaveValue(30);
  });

  it("salvar com a opção ligada manda os dias escolhidos", async () => {
    vi.mocked(updatePipelineConfig).mockClear();
    render(<PipelinesClient pipelines={[comRecorte({})]} podeEditarConfig />);
    abrirEditores();

    fireEvent.click(caixa());
    fireEvent.change(campoDeDias(), { target: { value: "15" } });
    salvar();

    await vi.waitFor(() => expect(updatePipelineConfig).toHaveBeenCalledTimes(1));
    expect(vi.mocked(updatePipelineConfig).mock.calls[0]?.[1].ocultar_encerrados_dias).toBe(15);
  });

  it("desligar manda 0 EXPLÍCITO — a chave não pode ficar com o número antigo", async () => {
    vi.mocked(updatePipelineConfig).mockClear();
    render(
      <PipelinesClient
        pipelines={[comRecorte({ ocultar_encerrados_dias: 45 })]}
        podeEditarConfig
      />,
    );
    abrirEditores();

    fireEvent.click(caixa());
    salvar();

    await vi.waitFor(() => expect(updatePipelineConfig).toHaveBeenCalledTimes(1));
    const patch = vi.mocked(updatePipelineConfig).mock.calls[0]?.[1];
    // Um `undefined` aqui deixaria `45` no settings e os cards continuariam
    // sumindo do quadro de quem acabou de desligar a opção.
    expect(patch?.ocultar_encerrados_dias).toBe(0);
  });

  it("dias fora da faixa não salvam nada", () => {
    vi.mocked(updatePipelineConfig).mockClear();
    render(<PipelinesClient pipelines={[comRecorte({})]} podeEditarConfig />);
    abrirEditores();

    fireEvent.click(caixa());
    fireEvent.change(campoDeDias(), { target: { value: "0" } });
    salvar();

    // O schema recusaria o save inteiro com a mensagem genérica de validação;
    // barrar na tela é o que permite dizer QUAL campo está errado.
    expect(updatePipelineConfig).not.toHaveBeenCalled();
  });
});

describe("o vocabulário do funil fala português (doc 249, resposta B)", () => {
  // Os rótulos eram "Lead/Deal/Won/Lost" em inglês, e um funil sem vocabulário
  // gravado abria a caixa do card com "Deal". O card se chama "Negócio".
  const SEM_VOCABULARIO: PipelineRow = { ...FUNIL, vocabulary: null };

  it("os quatro rótulos estão em português, e nenhum em inglês", () => {
    render(<PipelinesClient pipelines={[SEM_VOCABULARIO]} etapas={{}} podeEditarConfig />);
    abrirEditores();
    for (const rotulo of ["Contact", "Deal", "Won", "Lost"]) {
      expect(screen.getByText(rotulo, { selector: "label" })).toBeInTheDocument();
    }
    for (const ingles of ["Lead", "Deal", "Won", "Lost"]) {
      expect(screen.queryByText(ingles, { selector: "label" })).toBeNull();
    }
  });

  it("sem vocabulário gravado, as caixas abrem e salvam os nomes neutros", () => {
    vi.mocked(updatePipelineConfig).mockClear();
    render(<PipelinesClient pipelines={[SEM_VOCABULARIO]} etapas={{}} podeEditarConfig />);
    abrirEditores();
    fireEvent.click(screen.getByRole("button", { name: "Save vocabulary and fields" }));

    expect(vi.mocked(updatePipelineConfig).mock.calls.at(-1)![1].vocabulary).toEqual({
      lead: "Contact",
      deal: "Deal",
      won: "Won",
      lost: "Lost",
    });
  });
});

describe("a janela do negócio perdido que volta (#4076)", () => {
  const comJanela = (settings: Record<string, unknown>): PipelineRow => ({
    id: "77777777-7777-4777-8777-777777777777",
    name: "Sales",
    slug: "vendas",
    vocabulary: null,
    is_default: true,
    settings,
  });

  const caixa = () =>
    screen.getByRole("checkbox", {
      name: /Reopen the lost deal when the contact writes again/i,
    });
  const campoDeDias = () =>
    screen.getByLabelText(/Days to reopen the lost deal/i) as HTMLInputElement;
  const salvar = () =>
    fireEvent.click(screen.getByRole("button", { name: /Save vocabulary and fields/i }));
  const patchSalvo = () => vi.mocked(updatePipelineConfig).mock.calls.at(-1)![1];

  beforeEach(() => vi.mocked(updatePipelineConfig).mockClear());

  it("relê o que está salvo: caixa marcada e os dias do settings", () => {
    render(
      <PipelinesClient pipelines={[comJanela({ reabrir_perdido_dias: 45 })]} podeEditarConfig />,
    );
    abrirEditores();

    expect(caixa()).toBeChecked();
    expect(campoDeDias()).toHaveValue(45);
  });

  it("funil sem a opção nasce DESMARCADO, com a sugestão no campo — o padrão não muda", () => {
    render(<PipelinesClient pipelines={[comJanela({})]} podeEditarConfig />);
    abrirEditores();

    expect(caixa()).not.toBeChecked();
    expect(campoDeDias()).toHaveValue(30);
    expect(campoDeDias()).toBeDisabled();
  });

  it("marcar e escolher 10 dias manda a janela no patch", () => {
    render(<PipelinesClient pipelines={[comJanela({})]} podeEditarConfig />);
    abrirEditores();

    fireEvent.click(caixa());
    fireEvent.change(campoDeDias(), { target: { value: "10" } });
    salvar();

    expect(patchSalvo().reabrir_perdido_dias).toBe(10);
  });

  it("DESMARCAR manda `0`, e não omite a chave — senão a janela antiga continuaria valendo", () => {
    render(
      <PipelinesClient pipelines={[comJanela({ reabrir_perdido_dias: 45 })]} podeEditarConfig />,
    );
    abrirEditores();

    fireEvent.click(caixa());
    salvar();

    expect(patchSalvo().reabrir_perdido_dias).toBe(0);
  });

  it("janela sem dia nenhum é barrada na tela, com o campo certo no aviso", () => {
    render(<PipelinesClient pipelines={[comJanela({})]} podeEditarConfig />);
    abrirEditores();

    fireEvent.click(caixa());
    fireEvent.change(campoDeDias(), { target: { value: "0" } });
    salvar();

    // O schema recusaria o save inteiro com a mensagem genérica de validação;
    // barrar na tela é o que permite dizer QUAL campo está errado.
    expect(updatePipelineConfig).not.toHaveBeenCalled();
  });

  it("só no funil que o servidor lê: o padrão e o de clientes, nunca um secundário", () => {
    const SECUNDARIO: PipelineRow = {
      ...comJanela({}),
      id: "88888888-8888-4888-8888-888888888888",
      name: "Pós-venda",
      slug: "pos-venda",
      is_default: false,
    };
    render(
      <PipelinesClient
        pipelines={[{ ...comJanela({}), is_default: true }, SECUNDARIO]}
        podeEditarConfig
      />,
    );
    abrirEditores();

    // `garantirLeadDaConversa` lê a opção do funil onde o card nasceria; num
    // secundário ela nunca seria consultada, e a tela mentiria.
    expect(
      screen.queryAllByRole("checkbox", {
        name: /Reopen the lost deal when the contact writes again/i,
      }),
    ).toHaveLength(1);
  });
});

describe("mostrar no resumo da passagem (#4303)", () => {
  const FUNIL_DO_RESUMO: PipelineRow = {
    id: "66666666-6666-4666-8666-666666666666",
    name: "Energia",
    slug: "energia",
    vocabulary: null,
    settings: {
      fields: [{ key: "consumo_kwh", label: "Consumo (kWh)", type: "number" }],
    },
  };
  const FUNIL_DO_RESUMO_LIGADO: PipelineRow = {
    ...FUNIL_DO_RESUMO,
    settings: {
      fields: [
        {
          key: "consumo_kwh",
          label: "Consumo (kWh)",
          type: "number",
          mostrar_no_resumo_da_passagem: true,
        },
      ],
    },
  };

  const tela = (p: PipelineRow) => {
    render(<PipelinesClient pipelines={[p]} podeEditarConfig />);
    abrirEditores();
  };
  const patchSalvo = () => vi.mocked(updatePipelineConfig).mock.calls.at(-1)![1];

  beforeEach(() => vi.mocked(updatePipelineConfig).mockClear());

  it("vem DESLIGADO — o funil de hoje não muda de comportamento", () => {
    tela(FUNIL_DO_RESUMO);
    expect(
      screen.getByLabelText("Mostrar no resumo da passagem — Consumo (kWh)"),
    ).not.toBeChecked();
  });

  it("marcar grava a opção no campo", () => {
    tela(FUNIL_DO_RESUMO);
    fireEvent.click(screen.getByLabelText("Mostrar no resumo da passagem — Consumo (kWh)"));
    fireEvent.click(screen.getByRole("button", { name: "Save vocabulary and fields" }));

    expect(patchSalvo().fields?.[0]?.mostrar_no_resumo_da_passagem).toBe(true);
  });

  it("desmarcar APAGA a chave — o jsonb não guarda opção morta", () => {
    tela(FUNIL_DO_RESUMO_LIGADO);
    const caixa = screen.getByLabelText("Mostrar no resumo da passagem — Consumo (kWh)");
    expect(caixa).toBeChecked();

    fireEvent.click(caixa);
    fireEvent.click(screen.getByRole("button", { name: "Save vocabulary and fields" }));

    expect(patchSalvo().fields?.[0]).not.toHaveProperty("mostrar_no_resumo_da_passagem");
  });

  it("campo do CONTATO não oferece o interruptor — o valor dele não está no card", () => {
    tela({
      ...FUNIL_DO_RESUMO,
      settings: { fields: [{ key: "cpf", label: "CPF", type: "text", escopo: "contato" }] },
    });
    expect(screen.queryByLabelText("Mostrar no resumo da passagem — CPF")).toBeNull();
  });
});

describe("categorias de perda do funil (#4437)", () => {
  const FUNIL_DA_LOJA: PipelineRow = {
    id: "55555555-5555-4555-8555-555555555555",
    name: "Store",
    slug: "loja",
    vocabulary: null,
    settings: {
      // O banco real da issue: dois motivos administrativos sem categoria e o
      // "Possível fraude" com "Risco" gravado à mão, fora da lista de fábrica.
      lost_reasons: ["É fornecedor", "Card duplicado", { label: "Possível fraude", categoria: "Risk" }],
    },
  };
  const FUNIL_DA_LOJA_DECLARADO: PipelineRow = {
    ...FUNIL_DA_LOJA,
    settings: {
      ...FUNIL_DA_LOJA.settings,
      lost_reason_categories: ["Client", "Risk", "Operacional"],
    },
  };

  const tela = (p: PipelineRow) => {
    render(<PipelinesClient pipelines={[p]} podeEditarConfig />);
    abrirEditores();
  };
  const patchSalvo = () => vi.mocked(updatePipelineConfig).mock.calls.at(-1)![1];
  const motivos = () => screen.getByLabelText("Loss reasons") as HTMLInputElement;
  const salvar = () =>
    fireEvent.click(screen.getByRole("button", { name: "Save vocabulary and fields" }));

  beforeEach(() => vi.mocked(updatePipelineConfig).mockClear());

  it("funil que nunca declarou abre com as cinco de FÁBRICA e com a que já está em uso", () => {
    tela(FUNIL_DA_LOJA);
    for (const categoria of ["Client", "Concorrência", "Mérito", "Nós", "Ausência", "Risk"]) {
      expect(screen.getByTestId(`categoria-${categoria}`)).toBeInTheDocument();
    }
    // A consequência de esconder fica à vista: o "Risco" está em uso.
    expect(screen.getByTestId("categoria-Risco").textContent).toContain("in use 1");
  });

  it("o menu do motivo oferece as categorias DO FUNIL, não a lista fixa", async () => {
    tela(FUNIL_DA_LOJA_DECLARADO);

    await userEvent.click(screen.getByLabelText("Categoria do motivo É fornecedor"));

    expect(screen.getByRole("option", { name: "Operacional" })).toBeInTheDocument();
    // "Mérito" não está na lista DESTE funil: oferecê-la seria voltar ao código.
    expect(screen.queryByRole("option", { name: "Mérito" })).toBeNull();
  });

  it("renomear o motivo na caixa MANTÉM a categoria dele", () => {
    tela(FUNIL_DA_LOJA_DECLARADO);

    fireEvent.change(motivos(), { target: { value: "É fornecedor, Fraude confirmada" } });
    salvar();

    expect(patchSalvo().lost_reasons).toEqual([
      "É fornecedor",
      { label: "Fraude confirmada", categoria: "Risk" },
    ]);
  });

  it("esconder categoria tira do menu sem apagar o vínculo de quem já a usa", () => {
    tela(FUNIL_DA_LOJA_DECLARADO);

    fireEvent.click(screen.getByLabelText("Esconder categoria Risco"));
    salvar();

    const patch = patchSalvo();
    expect(patch.lost_reason_categories).toEqual(["Client", "Operacional"]);
    // O motivo continua "Risco": esconder a categoria é não oferecê-la aos
    // outros motivos, não reescrever o dado de quem já a tinha.
    expect(patch.lost_reasons).toContainEqual({ label: "Possível fraude", categoria: "Risk" });
  });

  it("acrescentar categoria grava a lista do funil", () => {
    tela(FUNIL_DA_LOJA_DECLARADO);

    const nova = screen.getByLabelText("New category") as HTMLInputElement;
    fireEvent.change(nova, { target: { value: "Fraude" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    salvar();

    expect(patchSalvo().lost_reason_categories).toEqual([
      "Client",
      "Risk",
      "Operacional",
      "Fraude",
    ]);
  });

  it("salvar sem tocar nas categorias NÃO reescreve a lista do funil", () => {
    tela(FUNIL_DA_LOJA_DECLARADO);
    salvar();
    // Funil que não declarou nada continua sem a chave: a fábrica + o que os
    // motivos usam já respondem, e gravar a lista aqui criaria dado à toa.
    expect(patchSalvo()).not.toHaveProperty("lost_reason_categories");
  });
});
