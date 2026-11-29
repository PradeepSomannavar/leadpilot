import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { TABELA, TABELA_PK_CRUA, DESCRICAO, LINHAS } = vi.hoisted(() => {
  const DESCRICAO = "descricao muito longa ".repeat(6).trim();
  const base = {
    schema: "public",
    tipo: "tabela" as const,
    colunas: [],
    estimativaLinhas: 3,
  };
  return {
    DESCRICAO,
    TABELA: { ...base, nome: "pedidos", chavePrimaria: ["id"] },
    // Reproduz o defeito de produção: a introspecção devolvia a PK como o
    // literal cru `"{id}"` (string), e o cliente quebrava ao iterar.
    TABELA_PK_CRUA: { ...base, nome: "legado", chavePrimaria: "{id}" as unknown as string[] },
    LINHAS: [{ id: 1, descricao: DESCRICAO }],
  };
});

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));

vi.mock("@/hooks/external-db/useCatalogoExterno", () => ({
  useCatalogoExterno: () => ({
    data: [TABELA, TABELA_PK_CRUA],
    isLoading: false,
    isError: false,
    isSuccess: true,
  }),
}));

vi.mock("@/hooks/external-db/useDadosExternos", () => ({
  useDadosExternos: () => ({
    data: { colunas: ["id", "descricao"], linhas: LINHAS },
    isLoading: false,
    isError: false,
  }),
}));

import { ExploradorDeDados } from "./ExploradorDeDados";

const CHAVE_LARGURAS = "external-db:conn-1:public.pedidos:larguras";
const CHAVE_ALTURAS = "external-db:conn-1:public.pedidos:alturas";

function larguraDaColuna(indice: number): number {
  const coluna = document.querySelectorAll("col")[indice];
  if (!coluna) throw new Error(`coluna ${indice} não renderizou`);
  return Number.parseInt((coluna as HTMLElement).style.width, 10);
}

function alcaDeColuna(indice: number): HTMLElement {
  const alca = screen.getAllByRole("separator", { name: "Adjust column width" })[indice];
  if (!alca) throw new Error(`alça da coluna ${indice} não renderizou`);
  return alca;
}

function alcaDaLinha(indice: number): HTMLElement {
  const alca = screen.getAllByRole("separator", { name: "Adjust row height" })[indice];
  if (!alca) throw new Error(`alça da linha ${indice} não renderizou`);
  return alca;
}

async function abrirGrade() {
  render(<ExploradorDeDados connectionId="conn-1" />);
  await userEvent.click(screen.getByRole("button", { name: "pedidos" }));
  await screen.findByText(DESCRICAO);
}

beforeEach(() => {
  window.localStorage.clear();
  window.HTMLElement.prototype.setPointerCapture = vi.fn();
  window.HTMLElement.prototype.releasePointerCapture = vi.fn();
  window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
});

describe("ExploradorDeDados — compact and resizable view", () => {
  it("starts compact: value truncated on one line without stretching the cell", async () => {
    await abrirGrade();
    expect(screen.getByText("descricao")).toBeInTheDocument();
    const celulaLonga = screen.getByText(DESCRICAO);
    expect(celulaLonga.className).toContain("truncate");
    expect(celulaLonga.className).not.toContain("whitespace-pre-wrap");
  });

  it("does not break when the PK arrives as a raw string instead of a list", async () => {
    render(<ExploradorDeDados connectionId="conn-1" />);
    await userEvent.click(screen.getByRole("button", { name: "legado" }));
    expect(await screen.findByText(DESCRICAO)).toBeInTheDocument();
  });

  it("widens the column using the keyboard arrow on the resize handle", async () => {
    await abrirGrade();
    const antes = larguraDaColuna(1);
    alcaDeColuna(1).focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(larguraDaColuna(1)).toBe(antes + 24);
  });

  it("widens the column by dragging the header edge, as in a spreadsheet", async () => {
    await abrirGrade();
    const antes = larguraDaColuna(1);
    fireEvent.pointerDown(alcaDeColuna(1), { button: 0, clientX: 200, pointerId: 1 });
    fireEvent.pointerMove(document, { clientX: 260 });
    fireEvent.pointerUp(document, { clientX: 260 });
    expect(larguraDaColuna(1)).toBe(antes + 60);
  });

  it("increases row height by dragging the bottom edge and shows wrapped content", async () => {
    await abrirGrade();
    fireEvent.pointerDown(alcaDaLinha(0), { button: 0, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(document, { clientY: 160 });
    fireEvent.pointerUp(document, { clientY: 160 });

    const celulaLonga = screen.getByText(DESCRICAO);
    expect(celulaLonga.style.height).toBe("92px");
    expect(celulaLonga.className).toContain("whitespace-pre-wrap");
    expect(window.localStorage.getItem(CHAVE_ALTURAS)).toBeTruthy();
  });

  it("stores width and height adjustments per table in the browser", async () => {
    await abrirGrade();
    alcaDeColuna(1).focus();
    await userEvent.keyboard("{ArrowRight}");
    fireEvent.pointerDown(alcaDaLinha(0), { button: 0, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(document, { clientY: 120 });
    fireEvent.pointerUp(document, { clientY: 120 });

    expect(window.localStorage.getItem(CHAVE_LARGURAS)).toBeTruthy();
    expect(window.localStorage.getItem(CHAVE_ALTURAS)).toBeTruthy();
  });
});
