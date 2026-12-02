import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TabelaDeCampanhas } from "@/app/app/ads/meta/_components/TabelaDeCampanhas";
import type { LinhaDeCampanha } from "@/lib/plataformas-de-anuncio/types";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));

afterEach(cleanup);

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
  const body = screen.getAllByRole("rowgroup")[1];
  if (!body) throw new Error("esperava o corpo da tabela");
  return within(body)
    .getAllByRole("row")
    .map((row) => (row.textContent ?? "").trim());
}


const ROWS_IN_ORDER_OF_API = [
  row("Captação: janeiro", "2024-01-09T11:00:00+0000", { veiculacao: "PAUSED" }),
  row("Cadastro: Agenda Cheia", "2026-03-02T08:15:00+0000", { veiculacao: "PAUSED" }),
  row("Engajamento: Astra Mídia", "2026-08-14T09:31:10+0000"),
];

describe("the campaign table opens to the most recent campaign", () => {
  it("shows the newest one first, even when receiving the order from the platform", () => {
    render(<TabelaDeCampanhas linhas={ROWS_IN_ORDER_OF_API} moeda="BRL" />);

    const [first] = namesInScreen();
    expect(first).toContain("Engajamento: Astra Mídia");
    expect(namesInScreen()[2]).toContain("Captação: janeiro");
  });

  it("control exists, with the three orders", () => {
    render(<TabelaDeCampanhas linhas={ROWS_IN_ORDER_OF_API} moeda="BRL" />);

    const selector = screen.getByLabelText("Sort by") as HTMLSelectElement;
    expect(selector.value).toBe("mais_recentes");
    expect([...selector.options].map((o) => o.value)).toEqual([
      "mais_recentes",
      "mais_antigas",
      "status",
    ]);
  });

  it("changing to `mais_antigas` reorders what is drawn", () => {
    render(<TabelaDeCampanhas linhas={ROWS_IN_ORDER_OF_API} moeda="BRL" />);

    fireEvent.change(screen.getByLabelText("Sort by"), { target: { value: "mais_antigas" } });

    const [first] = namesInScreen();
    expect(first).toContain("Captação: janeiro");
    expect(namesInScreen()[2]).toContain("Engajamento: Astra Mídia");
  });

  it("switching to `status` puts whoever is delivering first", () => {
    render(<TabelaDeCampanhas linhas={ROWS_IN_ORDER_OF_API} moeda="BRL" />);

    fireEvent.change(screen.getByLabelText("Sort by"), { target: { value: "status" } });

    const [first] = namesInScreen();

    expect(first).toContain("Engajamento: Astra Mídia");
  });
});
