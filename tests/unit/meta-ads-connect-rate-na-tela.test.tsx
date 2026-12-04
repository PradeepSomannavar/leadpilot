import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TabelaDeCampanhas } from "@/app/app/ads/meta/_components/TabelaDeCampanhas";
import type { LinhaDeCampanha } from "@/lib/plataformas-de-anuncio/types";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));

afterEach(cleanup);


function row(adjustments: Partial<LinhaDeCampanha> = {}): LinhaDeCampanha {
  return {
    campanhaId: "120254402954150350",
    nome: "Cadastro: Agenda Cheia",
    status: "ACTIVE",
    veiculacao: "ACTIVE",
    objetivo: "OUTCOME_LEADS",
    criadaEm: "2026-03-02T08:15:00+0000",
    iniciadaEm: "2026-03-03T08:15:00+0000",
    resultado: {
      valor: 13,
      custoPorResultado: 28.05,
      indicador: "actions:offsite_conversion.fb_pixel_lead",
    },
    gasto: 364.63,
    impressoes: 21281,
    alcance: 13894,
    cpm: 17.13,
    ctr: 2.02,
    connectRate: 70,
    frequencia: 1.53,
    cpc: 0.85,
    hookRate: 1.95,
    thruPlays: 7,
    ...adjustments,
  };
}

function labelsOfColumns(): string[] {
  return screen.getAllByRole("columnheader").map((th) => (th.textContent ?? "").trim());
}

describe("Connect rate on screen", () => {
  it("is born between CTR and Frequency, and the table has 16 columns", () => {
    render(<TabelaDeCampanhas linhas={[row()]} moeda="BRL" />);

    const labels = labelsOfColumns();


    expect(labels).toHaveLength(16);
    expect(labels[11]).toBe("Connect rate");
    expect(labels[10]).toBe("CTR");
    expect(labels[12]).toBe("Frequency");
  });

  it("takes the formula in `title`, as Hook Rate takes the numerator", () => {
    render(<TabelaDeCampanhas linhas={[row()]} moeda="BRL" />);

    const column = screen
      .getAllByRole("columnheader")
      .find((th) => (th.textContent ?? "").includes("Connect rate"));

    expect(column?.getAttribute("title")).toBe("Page views ÷ link clicks");
  });

  it("formats percentage like neighboring percentage columns", () => {
    render(<TabelaDeCampanhas linhas={[row({ connectRate: 70 })]} moeda="BRL" />);

    expect(screen.getByText("70,00%")).toBeTruthy();
  });

  it("shows “—” when there was no measurement — never 0.00%", () => {
    render(<TabelaDeCampanhas linhas={[row({ connectRate: null })]} moeda="BRL" />);

    const body = screen.getAllByRole("row")[1];
    if (!body) throw new Error("esperava a linha da campanha");
    const celulas = within(body).getAllByRole("cell");



    expect(celulas[11]?.textContent).toBe("—");
    expect(within(body).queryByText("0,00%")).toBeNull();
  });
});

describe("the name of the campaign on mobile", () => {
  it("the 1st cell and the name within it stop at 9rem below md and return to 22rem above", () => {
    render(<TabelaDeCampanhas linhas={[row()]} moeda="BRL" />);

    const name = screen.getByTitle("Cadastro: Agenda Cheia");
    const celula = name.closest("td");
    if (!celula) throw new Error("esperava o nome dentro de uma célula");

    for (const el of [celula, name]) {
      expect(el.classList.contains("max-w-[9rem]")).toBe(true);
      expect(el.classList.contains("md:max-w-[22rem]")).toBe(true);
      expect(el.classList.contains("max-w-[22rem]")).toBe(false);
    }
    expect(name.classList.contains("truncate")).toBe(true);
  });
});
