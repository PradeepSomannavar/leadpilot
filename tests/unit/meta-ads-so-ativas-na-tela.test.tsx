import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TabelaDeCampanhas } from "@/app/app/ads/meta/_components/TabelaDeCampanhas";
import type { LinhaDeCampanha } from "@/lib/plataformas-de-anuncio/types";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));

afterEach(() => {
  cleanup();

  window.localStorage.clear();
});

function row(
  campaignId: string,
  createdIn: string | null,
  adjustments: Partial<LinhaDeCampanha> = {},
): LinhaDeCampanha {
  return {
    campanhaId: campaignId,
    nome: campaignId,
    status: "ACTIVE",
    veiculacao: "ACTIVE",
    objetivo: "OUTCOME_LEADS",
    criadaEm: createdIn,
    iniciadaEm: createdIn,
    resultado: { valor: null, custoPorResultado: null, indicador: null },
    gasto: 10,
    impressoes: 100,
    alcance: 80,
    cpm: 5,
    ctr: 1,
    connectRate: null,
    frequencia: 1.2,
    cpc: 0.5,
    hookRate: null,
    thruPlays: null,
    ...adjustments,
  };
}


function namesInScreen(): string[] {
  const body = screen.queryAllByRole("rowgroup")[1];
  if (!body) return [];
  return within(body)
    .getAllByRole("row")
    .map((row) => within(row).getAllByRole("cell")[0]?.textContent?.trim() ?? "");
}

function box(): HTMLInputElement {
  return screen.getByLabelText("Active only") as HTMLInputElement;
}

const PHRASE_FILTER = "No active campaign in this period.";


const MISTURADAS = [
  row("Captação: janeiro", "2024-01-09T11:00:00+0000", {
    status: "ARCHIVED",
    veiculacao: "ARCHIVED",
  }),
  row("Cadastro: Agenda Cheia", "2026-03-02T08:15:00+0000", {
    status: "PAUSED",
    veiculacao: "PAUSED",
  }),
  row("Engajamento: Astra Mídia", "2026-08-14T09:31:10+0000"),

  row("Remarketing: carrinho", "2026-09-20T10:00:00+0000", { veiculacao: "ADSET_PAUSED" }),
  row("No status", "2026-10-01T10:00:00+0000", { status: null, veiculacao: null }),
];

describe('the "Only active" box in the campaign table', () => {
  it("exists, unchecked, and the table shows everything as before", () => {
    render(<TabelaDeCampanhas linhas={MISTURADAS} moeda="BRL" />);

    expect(box().checked).toBe(false);
    expect(namesInScreen()).toEqual([
      "No status",
      "Remarketing: carrinho",
      "Engajamento: Astra Mídia",
      "Cadastro: Agenda Cheia",
      "Captação: janeiro",
    ]);
  });

  it("checked, leaves only the ACTIVE ones, in the order of the selector", () => {
    render(<TabelaDeCampanhas linhas={MISTURADAS} moeda="BRL" />);

    fireEvent.click(box());

    expect(box().checked).toBe(true);
    expect(namesInScreen()).toEqual(["Remarketing: carrinho", "Engajamento: Astra Mídia"]);
  });

  it("changing the order with the box checked reorders only the active ones", () => {
    render(<TabelaDeCampanhas linhas={MISTURADAS} moeda="BRL" />);

    fireEvent.click(box());
    fireEvent.change(screen.getByLabelText("Sort by"), { target: { value: "mais_antigas" } });

    expect(namesInScreen()).toEqual(["Engajamento: Astra Mídia", "Remarketing: carrinho"]);
  });

  it("uncheck returns all lines", () => {
    render(<TabelaDeCampanhas linhas={MISTURADAS} moeda="BRL" />);

    fireEvent.click(box());
    fireEvent.click(box());

    expect(namesInScreen()).toHaveLength(MISTURADAS.length);
    expect(screen.queryByText(PHRASE_FILTER)).toBeNull();
  });

  it("checked and none active, shows the filter phrase and keeps the box at hand", () => {
    const withoutActive = MISTURADAS.filter((l) => l.status !== "ACTIVE");
    render(<TabelaDeCampanhas linhas={withoutActive} moeda="BRL" />);

    expect(screen.queryByText(PHRASE_FILTER)).toBeNull();
    fireEvent.click(box());

    expect(screen.getByText(PHRASE_FILTER)).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText(/Ou a conta ainda não tem campanhas/)).toBeNull();


    fireEvent.click(box());
    expect(namesInScreen()).toHaveLength(withoutActive.length);
  });

  it("account without any campaign continues with the empty account phrase, not the one in the filter", () => {
    render(<TabelaDeCampanhas linhas={[]} moeda="BRL" />);

    expect(screen.getByText(/No campaigns in this period\./)).toBeTruthy();
    expect(screen.queryByText(PHRASE_FILTER)).toBeNull();
  });
});
