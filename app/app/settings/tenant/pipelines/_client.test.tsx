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
  stageAnchor: () => "etapas",
}));
vi.mock("./_mapping", () => ({
  AgentMappingSection: () => null,
  mappingAnchor: () => "mapeamento",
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
import { importCsvOptions } from "@/lib/leads/fields-pesquisaveis";
import { TYPE_LABELS } from "@/lib/schemas/field-labels";
import { NAV_DESTINATIONS } from "@/lib/navigation/registry";
import {
  PipelinesClient,
  FIELD_TYPES,
  typeHasOptions,
  type PipelineStage,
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

describe("field types offered by the pipeline screen", () => {
  it("offers EVERY type accepted by the schema — a shorter list leaves a saved field without a selector", () => {
    const doSchema = [...customFieldSchema.shape.type.options].sort();
    const daTela = [...FIELD_TYPES].sort();
    expect(daTela).toEqual(doSchema);
  });

  it("shows options for every closed list, not just `select`", () => {
    expect(typeHasOptions("select")).toBe(true);
    expect(typeHasOptions("multiselect")).toBe(true);
    // Um tipo de texto livre não tem lista para editar.
    expect(typeHasOptions("text")).toBe(false);
    expect(typeHasOptions("date")).toBe(false);
  });
});

describe("field-type labels (#3037)", () => {
  it("the map covers EVERY schema type, and no label is the technical name", () => {
    const doSchema = [...customFieldSchema.shape.type.options].sort();
    expect(Object.keys(TYPE_LABELS).sort()).toEqual(doSchema);

    for (const tipo of doSchema) {
      const rotulo = TYPE_LABELS[tipo];
      expect(rotulo.trim().length, `rótulo vazio para ${tipo}`).toBeGreaterThan(0);
      expect(rotulo, `${tipo} continua com nome técnico`).not.toBe(tipo);
    }
  });

  it("the trigger shows the LABEL — including the two previously confused", () => {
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

describe("the type column does not truncate the label (#3099)", () => {
  it("declares 13rem for the column, not the truncating 8rem", () => {
    render(<PipelinesClient pipelines={[FUNIL]} podeEditarConfig />);
    abrirEditores();

    const linha = screen.getByLabelText(/Field type 1/i).closest("div");
    expect(linha?.className).toContain("lg:grid-cols-[1fr_1fr_13rem_auto]");
    expect(linha?.className).not.toContain("8rem");
  });

  it("splits the row into columns only from lg — at md, Chave and Rótulo had 46 px", () => {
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

  it("the trigger carries the FULL label in title", () => {
    render(<PipelinesClient pipelines={[FUNIL]} podeEditarConfig />);
    abrirEditores();

    expect(screen.getByLabelText(/Field type 1/i).getAttribute("title")).toBe(
      "Multiple-choice list",
    );
  });
});

describe("an already saved multiselect field", () => {
  it("opens with the type visible, not an empty selector", () => {
    render(<PipelinesClient pipelines={[FUNIL]} podeEditarConfig />);
    abrirEditores();

    const seletor = screen.getByLabelText(/Field type 1/i);
    // O texto do gatilho do Radix é o RÓTULO do item casado (issue #3037).
    // Vazio = nenhum `SelectItem` bateu com o `value`, que é o defeito antigo.
    expect(seletor.textContent?.trim()).toBe("Multiple-choice list");
  });

  it("allows editing options — otherwise the field becomes read-only", () => {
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

describe("the options input for a closed-list field", () => {
  it("does not erase a newly typed comma — without it, the second option cannot be created", () => {
    render(<PipelinesClient pipelines={[FUNIL_SEM_OPCOES]} podeEditarConfig />);
    abrirEditores();
    abrirOpcoes(1);

    const opcoes = screen.getByLabelText(/Field options 1/i) as HTMLInputElement;
    digitar(opcoes, "Dor,");

    expect(opcoes).toHaveValue("Dor, ");
  });

  it("keeps the separator between ALL options when typing the list key by key", () => {
    render(<PipelinesClient pipelines={[FUNIL_SEM_OPCOES]} podeEditarConfig />);
    abrirEditores();
    abrirOpcoes(1);

    const opcoes = screen.getByLabelText(/Field options 1/i) as HTMLInputElement;
    digitar(opcoes, "Dor, Orçamento, Prazo");

    // Com o filtro de vazio no `onChange`, isto sairia "DorOrçamentoPrazo":
    // as vírgulas desaparecem e as palavras colam.
    expect(opcoes).toHaveValue("Dor, Orçamento, Prazo");
  });

  it("does not erase the space INSIDE a two-word option while typing", () => {
    render(<PipelinesClient pipelines={[FUNIL_SEM_OPCOES]} podeEditarConfig />);
    abrirEditores();
    abrirOpcoes(1);

    const opcoes = screen.getByLabelText(/Field options 1/i) as HTMLInputElement;
    digitar(opcoes, "Clareamento Dental, Implantes");

    // Mesma classe da vírgula: aparar o FIM do item a cada tecla apaga o espaço
    // recém-digitado, e a palavra seguinte cola ("ClareamentoDental").
    expect(opcoes).toHaveValue("Clareamento Dental, Implantes");
  });

  it("saves the full list, discarding only the empty trailing item", async () => {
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
    expect(patch?.fields?.[0]?.options?.map((o) => o.label)).toEqual(["Dor", "Orçamento"]);
  });

  it("saves each trimmed option with its internal space and without trailing space", async () => {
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

describe("searchable list: manually editing options after importing (#2521)", () => {
  const FUNIL_DESTINO: PipelineRow = {
    id: "33333333-3333-4333-8333-333333333333",
    name: "Viagens",
    slug: "viagens",
    vocabulary: null,
    settings: { fields: [{ key: "destino", label: "Destino", type: "searchable_select" }] },
  };

  it("adding an option does not change `value` or erase aliases from the CSV option", async () => {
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

describe("pipeline obrigatorio_em editor (#1536)", () => {
  const ETAPA_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const ETAPA_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const FUNIL_MARCADO_ID = "33333333-3333-4333-8333-333333333333";
  const ETAPAS: Record<string, PipelineStage[]> = {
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

  it("offers pipeline stages plus winning and losing, with nothing selected", () => {
    tela(FUNIL);

    expect(
      screen.getByLabelText("Require at Avaliação — Procedimentos de interesse"),
    ).not.toBeChecked();
    expect(
      screen.getByLabelText("Require at Proposta (antiga) — Procedimentos de interesse"),
    ).not.toBeChecked();
    expect(screen.getByLabelText("When won — Procedimentos de interesse")).not.toBeChecked();
    expect(screen.getByLabelText("When lost — Procedimentos de interesse")).not.toBeChecked();
  });

  it("the selection becomes `obrigatorio_em` in the single write entry point's patch", () => {
    tela(FUNIL);

    fireEvent.click(screen.getByLabelText("Require at Avaliação — Procedimentos de interesse"));
    fireEvent.click(screen.getByLabelText("When won — Procedimentos de interesse"));
    fireEvent.click(screen.getByRole("button", { name: "Save vocabulary and fields" }));

    expect(updatePipelineConfig).toHaveBeenCalledTimes(1);
    expect(patchSalvo().fields?.[0]?.obrigatorio_em).toEqual({
      etapas: [ETAPA_A],
      ao_ganhar: true,
    });
  });

  it("deselecting everything removes the key — the pipeline returns to its previous behavior", () => {
    tela(FUNIL_MARCADO);
    expect(screen.getByLabelText("Require at Avaliação — Dor")).toBeChecked();
    expect(screen.getByLabelText("When lost — Dor")).toBeChecked();

    fireEvent.click(screen.getByLabelText("Require at Avaliação — Dor"));
    fireEvent.click(screen.getByLabelText("When lost — Dor"));
    fireEvent.click(screen.getByRole("button", { name: "Save vocabulary and fields" }));

    expect(patchSalvo().fields?.[0]).not.toHaveProperty("obrigatorio_em");
  });

  it("the ARCHIVED stage stays visible and selectable — existing selections do not disappear", () => {
    tela(FUNIL_MARCADO);
    // A regra gravada aponta para ETAPA_A; ETAPA_B (arquivada) também aparece.
    const antiga = screen.getByLabelText("Require at Proposta (antiga) — Dor");
    expect(antiga).toBeInTheDocument();
    // O rótulo da coluna morta vem da própria lista, marcada — some da tela só
    // quando some do settings, nunca por baixo de quem a marcou.
    expect(antiga.closest("label")?.textContent).toContain("archived");
  });
});

describe("resuming a closed deal (#1538)", () => {
  beforeEach(() => vi.mocked(updatePipelineConfig).mockClear());
  const salvar = () =>
    fireEvent.click(screen.getByRole("button", { name: "Save vocabulary and fields" }));

  it("starts disabled and enabling saves `reabertura: novo_negocio` through the single write entry point", () => {
    render(<PipelinesClient pipelines={[FUNIL]} etapas={{}} podeEditarConfig />);
    abrirEditores();
    const caixa = screen.getByLabelText("A closed deal that comes back opens a new deal");
    expect(caixa).not.toBeChecked();

    fireEvent.click(caixa);
    salvar();

    expect(vi.mocked(updatePipelineConfig).mock.calls.at(-1)![1].reabertura).toBe("novo_negocio");
  });

  it("an enabled pipeline opens selected, and disabling restores `mesmo_registro`", () => {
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

describe("order on winning (#1477)", () => {
  beforeEach(() => vi.mocked(updatePipelineConfig).mockClear());
  const salvar = () =>
    fireEvent.click(screen.getByRole("button", { name: "Save vocabulary and fields" }));
  const ROTULO = "Open a service order when a deal is won in this pipeline";

  it("starts disabled and enabling saves `comanda_no_ganho: true` through the single write entry point", () => {
    render(<PipelinesClient pipelines={[FUNIL]} etapas={{}} podeEditarConfig comandaDisponivel />);
    abrirEditores();
    const caixa = screen.getByLabelText(ROTULO);
    expect(caixa).not.toBeChecked();

    fireEvent.click(caixa);
    salvar();

    expect(vi.mocked(updatePipelineConfig).mock.calls.at(-1)![1].comanda_no_ganho).toBe(true);
  });

  it("an enabled pipeline opens selected, and disabling saves `false`", () => {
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

  it("without the finance module (#1907), the switch disappears and saving preserves the recorded value", () => {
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

describe("escreveMostrarQuando — the 'ainda não escolhi' item does not become a value", () => {
  it("choosing the empty value-selector item leaves the condition incomplete, so it is not saved", async () => {
    const { writeShowWhen: escreveMostrarQuando, normalizeShowWhen: normalizaMostrarQuando, NO_CONDITION_VALUE: SEM_VALOR_DA_CONDICAO } =
      await import("./_client");
    const meio = escreveMostrarQuando(
      { campo: "tipo", operador: "igual", valor: "Other" },
      { valor: SEM_VALOR_DA_CONDICAO },
    );
    expect(meio).toEqual({ campo: "tipo", operador: "igual" });
    expect(normalizaMostrarQuando(meio)).toBeUndefined();
  });
});

describe("multiple conditions in 'mostrar quando' (#4041)", () => {
  const AEREO = { campo: "tipo_servico", operador: "contem" as const, valor: "Passagem aérea" };
  const PACOTE = { campo: "tipo_servico", operador: "contem" as const, valor: "Pacote" };

  it("'+ condição' adds a blank row and the field selector fills it", async () => {
    const { addCondition: adicionaCondicao, writeConditionAtIndex: escreveCondicaoNoIndice } = await import("./_client");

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

  it("the selected mode survives editing a row", async () => {
    const { writeConditionAtIndex: escreveCondicaoNoIndice, writeShowWhenMode: escreveModoMostrarQuando } = await import("./_client");
    const lista = { modo: "qualquer" as const, condicoes: [AEREO, PACOTE] };
    const todas = escreveModoMostrarQuando(lista, "todas");
    expect(todas).toEqual({ modo: "todas", condicoes: [AEREO, PACOTE] });
    expect(escreveCondicaoNoIndice(todas, 0, { valor: "Pacote" })).toEqual({
      modo: "todas",
      condicoes: [{ ...AEREO, valor: "Pacote" }, PACOTE],
    });
  });

  it("'todas' selected with an incomplete row does not revert to 'qualquer'", async () => {
    const {
      addCondition: adicionaCondicao,
      writeConditionAtIndex: escreveCondicaoNoIndice,
      writeShowWhenMode: escreveModoMostrarQuando,
      normalizeShowWhen: normalizaMostrarQuando,
      removeConditionAtIndex: removeCondicaoNoIndice,
    } = await import("./_client");
    const { declaredMode: modoDeclarado } = await import("@/lib/schemas/show-when");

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

  it("removing the second row restores the SINGLE-condition format (the existing JSON)", async () => {
    const { removeConditionAtIndex: removeCondicaoNoIndice } = await import("./_client");
    expect(removeCondicaoNoIndice({ modo: "qualquer", condicoes: [AEREO, PACOTE] }, 1)).toEqual(
      AEREO,
    );
    // Remover a última apaga a condição: o campo volta a ser sempre visível.
    expect(removeCondicaoNoIndice(AEREO, 0)).toBeUndefined();
  });

  it("saving: the incomplete row is removed, complete rows stay, and the single condition returns intact", async () => {
    const { normalizeShowWhen: normalizaMostrarQuando } = await import("./_client");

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

describe("editor: two display conditions on the same field (#4041)", () => {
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

  it("opens with both rows and the mode, and '+ condição' adds the third", () => {
    render(<PipelinesClient pipelines={[COM_OU]} etapas={{}} podeEditarConfig />);
    abrirEditores();

    expect(screen.getByLabelText("Condition field Localizador do voo 1")).toBeDefined();
    expect(screen.getByLabelText("Condition field Localizador do voo 2")).toBeDefined();
    expect(screen.getByLabelText("Condition mode Localizador do voo")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /\+ condition/i }));

    expect(screen.getByLabelText("Condition field Localizador do voo 3")).toBeDefined();
  });

  it("saving records the list as received, not one condition per field", async () => {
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

describe("'Este campo pertence a' only in the default pipeline (#2791)", () => {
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

  it("without a marked pipeline, the first is the default — the selector appears only there", () => {
    render(<PipelinesClient pipelines={[funil(A, "Sales"), funil(B, "Pos")]} podeEditarConfig />);
    abrirEditores();
    expect(screen.getAllByLabelText(/Field scope 1/i)).toHaveLength(1);
    expect(screen.getAllByText("This field belongs to:")).toHaveLength(1);
  });

  it("with is_default on the second, the selector moves from the first to it", () => {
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

  it("in a secondary pipeline, a field ALREADY marked Contato retains the selector to undo it", () => {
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

describe("searchable list: the pipeline's multiple-choice control (#3182)", () => {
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

  it("starts disabled and enabling saves `multiple: true` in the patch", () => {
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

  it("an ALREADY multiple-choice field opens selected, and deselecting removes the key", () => {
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

  it("the control belongs only to `searchable_select` — it is absent on a regular `select`", () => {
    render(<PipelinesClient pipelines={[FUNIL_SEM_OPCOES]} podeEditarConfig />);
    abrirEditores();
    // controle: o editor ABRIU — sem isto o `toBeNull` abaixo passa com a tela fechada.
    expect(screen.getByLabelText(/Field scope 1/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Allow multiple choices 1/i)).toBeNull();
  });
});

describe("the add-field button and deal quota (#3111)", () => {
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

  it("contact fields do not hide the button: 20 deal fields plus 30 contact fields still allows adding", () => {
    render(<PipelinesClient pipelines={[funilCom(20, 30)]} podeEditarConfig />);
    abrirEditores();
    expect(screen.getByRole("button", { name: /Add field/i })).toBeInTheDocument();
  });

  it("50 deal fields hide the button, with or without contact fields", () => {
    render(<PipelinesClient pipelines={[funilCom(50, 5)]} podeEditarConfig />);
    abrirEditores();
    expect(screen.queryByRole("button", { name: /Add field/i })).toBeNull();
  });
});

describe("Configurações › Funis with long lists (#3176)", () => {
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

  it("a pipeline editor mounts only when expanded — node count proves it", () => {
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

  it("collapsing and reopening the editor preserves unsaved edits", () => {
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

  it("with hundreds of options in multiple pipelines, lists start COLLAPSED with the summary", () => {
    const { container } = telaDeViagens();
    abrirEditores();

    // O resumo aparece nos DOIS funis, com a contagem do campo.
    const resumos = screen.getAllByTestId("resumo-opcoes-2");
    expect(resumos).toHaveLength(2);
    for (const resumo of resumos) {
      expect(resumo.textContent).toContain("756 options");
      expect(resumo.textContent).toContain("Import CSV");
      expect(resumo.textContent).toContain("Export CSV");
    }
    // O primeiro campo do funil (297 opções, com apelido) também vem resumido.
    expect(screen.getAllByTestId("resumo-opcoes-1")[0]?.textContent).toContain("297 options");

    // E NADA das opções está montado: nem o input de edição da lista, nem a
    // caixa de importação CSV, nem os rótulos das 297+756 opções.
    expect(screen.queryAllByLabelText(/^Field options/)).toHaveLength(0);
    expect(container.querySelectorAll("textarea")).toHaveLength(0);
    expect(container.textContent).not.toContain("hotel 755");
    expect(container.textContent).not.toContain("destino 296");
  });

  it("opening a list shows THAT field's options with search and no more than one page", () => {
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

  it("three pipelines with long lists: no options mounted before someone requests them", () => {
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

  it("CSV export appears beside import in the SAME dialect, and the file returns through Importar", () => {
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
      expect(importCsvOptions([], csv).opcoes).toEqual([
        { value: "maceio-al", label: "Maceió (AL)", aliases: ["maceio", "mcz"] },
      ]);
    } finally {
      (URL as { createObjectURL?: unknown }).createObjectURL = semObjectURL;
      HTMLAnchorElement.prototype.click = cliqueOriginal;
    }
  });
});

describe("an organization without pipelines", () => {
  it("directs creation in Funis with a link — not to the person who installed the system", () => {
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

describe("Inbox conversation entry stage on screen (#3011)", () => {
  const ETAPA_ABERTA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const OUTRA_ABERTA = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const ETAPA_ARQUIVADA = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const ETAPA_GANHO = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

  const ETAPAS_DE_ENTRADA: Record<string, PipelineStage[]> = {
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

  it("the selector appears only in pipelines read by the server: default and customer, never secondary", () => {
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

  it("opens on the first stage when the pipeline declares nothing, without a warning", () => {
    montar(FUNIL);

    expect(seletor().textContent?.trim()).toBe("First pipeline stage (default)");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("the admin CHOOSES the stage on screen and the choice reaches the updatePipelineConfig patch", async () => {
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

  it("the screen reopens with the saved choice, and saving preserves the decision", async () => {
    montar(funilCom({ entrada_do_inbox: { ativa: true, stage_id: ETAPA_ABERTA } }));

    expect(seletor().textContent?.trim()).toBe("In progress");
    salvar();

    await vi.waitFor(() => expect(updatePipelineConfig).toHaveBeenCalledTimes(1));
    expect(patchSalvo().entrada_do_inbox).toEqual({ ativa: true, stage_id: ETAPA_ABERTA });
  });

  it("offers neither archived nor winning stages — the database would reject saving them", async () => {
    const user = userEvent.setup();
    montar(FUNIL);

    await user.click(seletor());
    expect(await screen.findByRole("option", { name: "In progress" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Old/ })).toBeNull();
    expect(screen.queryByRole("option", { name: /Closed/ })).toBeNull();
  });

  it("a pipeline that never declared anything does NOT gain a dead key in the patch", async () => {
    montar(FUNIL);

    salvar();

    await vi.waitFor(() => expect(updatePipelineConfig).toHaveBeenCalledTimes(1));
    // O settings de um funil intocado continua idêntico ao de antes do #3011.
    expect(patchSalvo()).not.toHaveProperty("entrada_do_inbox");
  });

  it("disabling RETAINS the chosen stage: reenabling does not require selecting again", async () => {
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

  it("a stage that is no longer valid: visible WARNING and the choice stays visible", () => {
    montar(funilCom({ entrada_do_inbox: { ativa: true, stage_id: ETAPA_ARQUIVADA } }));

    expect(screen.getByRole("alert").textContent).toContain("pipeline's first stage");
    expect(seletor().textContent?.trim()).toBe("Antiga (unavailable)");
  });

  it("a deleted stage (absent even from the list) also warns, as removed", () => {
    montar(
      funilCom({
        entrada_do_inbox: { ativa: true, stage_id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" },
      }),
    );

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(seletor().textContent?.trim()).toBe("Stage removed (unavailable)");
  });

  it("setting DISABLED with a remembered stage shows no warning — no fallback is happening", () => {
    montar(funilCom({ entrada_do_inbox: { ativa: false, stage_id: ETAPA_ABERTA } }));

    expect(screen.queryByRole("alert")).toBeNull();
    expect(seletor().textContent?.trim()).toBe("First pipeline stage (default)");
  });
});

describe("filtering old closed deals from the board (#2995)", () => {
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

  it("rereads saved data: selected checkbox and days from settings", () => {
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

  it("a pipeline without the option starts UNSELECTED with the suggestion in the field", () => {
    render(<PipelinesClient pipelines={[comRecorte({})]} podeEditarConfig />);
    abrirEditores();

    expect(caixa()).not.toBeChecked();
    // A sugestão preenche o campo para ligar/desligar não exigir digitação — e
    // ela NÃO é gravada enquanto a caixa estiver desmarcada (caso abaixo).
    expect(campoDeDias()).toHaveValue(30);
  });

  it("saving with the option enabled sends the chosen days", async () => {
    vi.mocked(updatePipelineConfig).mockClear();
    render(<PipelinesClient pipelines={[comRecorte({})]} podeEditarConfig />);
    abrirEditores();

    fireEvent.click(caixa());
    fireEvent.change(campoDeDias(), { target: { value: "15" } });
    salvar();

    await vi.waitFor(() => expect(updatePipelineConfig).toHaveBeenCalledTimes(1));
    expect(vi.mocked(updatePipelineConfig).mock.calls[0]?.[1].ocultar_encerrados_dias).toBe(15);
  });

  it("disabling sends an EXPLICIT 0 — the key must not retain the old number", async () => {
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

  it("days outside the range save nothing", () => {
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

describe("pipeline vocabulary follows the English migration terminology", () => {
  // Labels use the migration terminology; saved vocabulary remains user-owned.
  const SEM_VOCABULARIO: PipelineRow = { ...FUNIL, vocabulary: null };

  it("all four labels are English, with no Portuguese or legacy Lead label", () => {
    render(<PipelinesClient pipelines={[SEM_VOCABULARIO]} etapas={{}} podeEditarConfig />);
    abrirEditores();
    for (const rotulo of ["Contact", "Deal", "Won", "Lost"]) {
      expect(screen.getByText(rotulo, { selector: "label" })).toBeInTheDocument();
    }
    for (const portuguese of ["Contato", "Negócio", "Ganho", "Perdido"]) {
      expect(screen.queryByText(portuguese, { selector: "label" })).toBeNull();
    }
    expect(screen.queryByText("Lead", { selector: "label" })).toBeNull();
  });

  it("without saved vocabulary, inputs open and save the neutral names", () => {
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

describe("the return window for a lost deal (#4076)", () => {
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

  it("rereads saved data: selected checkbox and days from settings", () => {
    render(
      <PipelinesClient pipelines={[comJanela({ reabrir_perdido_dias: 45 })]} podeEditarConfig />,
    );
    abrirEditores();

    expect(caixa()).toBeChecked();
    expect(campoDeDias()).toHaveValue(45);
  });

  it("a pipeline without the option starts UNSELECTED with the suggestion in the field — default unchanged", () => {
    render(<PipelinesClient pipelines={[comJanela({})]} podeEditarConfig />);
    abrirEditores();

    expect(caixa()).not.toBeChecked();
    expect(campoDeDias()).toHaveValue(30);
    expect(campoDeDias()).toBeDisabled();
  });

  it("selecting and choosing 10 days sends the window in the patch", () => {
    render(<PipelinesClient pipelines={[comJanela({})]} podeEditarConfig />);
    abrirEditores();

    fireEvent.click(caixa());
    fireEvent.change(campoDeDias(), { target: { value: "10" } });
    salvar();

    expect(patchSalvo().reabrir_perdido_dias).toBe(10);
  });

  it("DESELECTING sends `0`, not an omitted key — otherwise the old window would still apply", () => {
    render(
      <PipelinesClient pipelines={[comJanela({ reabrir_perdido_dias: 45 })]} podeEditarConfig />,
    );
    abrirEditores();

    fireEvent.click(caixa());
    salvar();

    expect(patchSalvo().reabrir_perdido_dias).toBe(0);
  });

  it("a window with no days is blocked on screen with the correct field in the warning", () => {
    render(<PipelinesClient pipelines={[comJanela({})]} podeEditarConfig />);
    abrirEditores();

    fireEvent.click(caixa());
    fireEvent.change(campoDeDias(), { target: { value: "0" } });
    salvar();

    // O schema recusaria o save inteiro com a mensagem genérica de validação;
    // barrar na tela é o que permite dizer QUAL campo está errado.
    expect(updatePipelineConfig).not.toHaveBeenCalled();
  });

  it("only in pipelines read by the server: default and customer, never secondary", () => {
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

describe("show in the handoff summary (#4303)", () => {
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

  it("starts DISABLED — the current pipeline does not change behavior", () => {
    tela(FUNIL_DO_RESUMO);
    expect(
      screen.getByLabelText("Show in the handoff summary — Consumo (kWh)"),
    ).not.toBeChecked();
  });

  it("selecting saves the option in the field", () => {
    tela(FUNIL_DO_RESUMO);
    fireEvent.click(screen.getByLabelText("Show in the handoff summary — Consumo (kWh)"));
    fireEvent.click(screen.getByRole("button", { name: "Save vocabulary and fields" }));

    expect(patchSalvo().fields?.[0]?.mostrar_no_resumo_da_passagem).toBe(true);
  });

  it("deselecting REMOVES the key — jsonb does not retain a dead option", () => {
    tela(FUNIL_DO_RESUMO_LIGADO);
    const caixa = screen.getByLabelText("Show in the handoff summary — Consumo (kWh)");
    expect(caixa).toBeChecked();

    fireEvent.click(caixa);
    fireEvent.click(screen.getByRole("button", { name: "Save vocabulary and fields" }));

    expect(patchSalvo().fields?.[0]).not.toHaveProperty("mostrar_no_resumo_da_passagem");
  });

  it("a CONTACT field offers no switch — its value is not on the card", () => {
    tela({
      ...FUNIL_DO_RESUMO,
      settings: { fields: [{ key: "cpf", label: "CPF", type: "text", escopo: "contato" }] },
    });
    expect(screen.queryByLabelText("Show in the handoff summary — CPF")).toBeNull();
  });
});

describe("pipeline loss categories (#4437)", () => {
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

  it("a pipeline with no declaration opens with the five DEFAULT categories plus the one already in use", () => {
    tela(FUNIL_DA_LOJA);
    for (const categoria of ["Client", "Concorrência", "Mérito", "Nós", "Ausência", "Risk"]) {
      expect(screen.getByTestId(`categoria-${categoria}`)).toBeInTheDocument();
    }
    // A consequência de esconder fica à vista: o "Risco" está em uso.
    expect(screen.getByTestId("categoria-Risk").textContent).toContain("in use: 1");
  });

  it("the reason menu offers the PIPELINE'S categories, not the fixed list", async () => {
    tela(FUNIL_DA_LOJA_DECLARADO);

    await userEvent.click(screen.getByLabelText("Reason category É fornecedor"));

    expect(screen.getByRole("option", { name: "Operacional" })).toBeInTheDocument();
    // "Mérito" não está na lista DESTE funil: oferecê-la seria voltar ao código.
    expect(screen.queryByRole("option", { name: "Mérito" })).toBeNull();
  });

  it("renaming the reason in the input PRESERVES its category", () => {
    tela(FUNIL_DA_LOJA_DECLARADO);

    fireEvent.change(motivos(), { target: { value: "É fornecedor, Fraude confirmada" } });
    salvar();

    expect(patchSalvo().lost_reasons).toEqual([
      "É fornecedor",
      { label: "Fraude confirmada", categoria: "Risk" },
    ]);
  });

  it("hiding a category removes it from the menu without unlinking existing users", () => {
    tela(FUNIL_DA_LOJA_DECLARADO);

    fireEvent.click(screen.getByLabelText("Hide category Risk"));
    salvar();

    const patch = patchSalvo();
    expect(patch.lost_reason_categories).toEqual(["Client", "Operacional"]);
    // O motivo continua "Risco": esconder a categoria é não oferecê-la aos
    // outros motivos, não reescrever o dado de quem já a tinha.
    expect(patch.lost_reasons).toContainEqual({ label: "Possível fraude", categoria: "Risk" });
  });

  it("adding a category saves the pipeline's list", () => {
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

  it("saving without touching categories does NOT rewrite the pipeline's list", () => {
    tela(FUNIL_DA_LOJA_DECLARADO);
    salvar();
    // Funil que não declarou nada continua sem a chave: a fábrica + o que os
    // motivos usam já respondem, e gravar a lista aqui criaria dado à toa.
    expect(patchSalvo()).not.toHaveProperty("lost_reason_categories");
  });
});
