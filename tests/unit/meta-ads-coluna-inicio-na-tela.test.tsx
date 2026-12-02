import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { TabelaDeCampanhas } from "@/app/app/ads/meta/_components/TabelaDeCampanhas";
import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";
import type { LinhaDeCampanha } from "@/lib/plataformas-de-anuncio/types";

afterEach(cleanup);

function row(campaignId: string, startedIn: string | null): LinhaDeCampanha {
  return {
    campanhaId: campaignId,
    nome: campaignId,
    status: "ACTIVE",
    veiculacao: "ACTIVE",
    objetivo: "OUTCOME_LEADS",
    criadaEm: "2026-08-14T09:31:10+0000",
    iniciadaEm: startedIn,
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
  };
}

function desenhar(rows: LinhaDeCampanha[], idioma = "pt-BR") {
  render(
    <IdiomaProvider locale={idioma}>
      <TabelaDeCampanhas linhas={rows} moeda="BRL" />
    </IdiomaProvider>,
  );
}

function labels(): string[] {
  return screen.getAllByRole("columnheader").map((th) => (th.textContent ?? "").trim());
}


function startOf(id: string): string {
  const body = screen.getAllByRole("rowgroup")[1];
  if (!body) throw new Error("esperava o corpo da tabela");
  const queue = within(body)
    .getAllByRole("row")
    .find((r) => within(r).getAllByRole("cell")[0]?.textContent === id);
  if (!queue) throw new Error(`esperava a linha ${id}`);
  return (within(queue).getAllByRole("cell")[3]?.textContent ?? "").trim();
}

describe("Start column in the campaigns table", () => {
  it("comes right after the broadcast", () => {
    desenhar([row("Engagement", "2026-08-14T12:00:00+0000")]);

    const r = labels();
    expect(r[2]).toBe("Delivery");
    expect(r[3]).toBe("Start");
    expect(r[4]).toBe("Result");
  });

  it("shows start_time as dd/MM/yyyy", () => {
    desenhar([row("Engagement", "2026-08-14T12:00:00+0000")]);

    expect(startOf("Engagement")).toBe("14/08/2026");
  });

  it("campaign without start_time shows “—”, and the neighbors continue with the date", () => {
    desenhar([row("Sem data", null), row("Com data", "2025-03-05T12:00:00-0300")]);

    expect(startOf("Sem data")).toBe("—");
    expect(startOf("Com data")).toBe("05/03/2025");
  });

  it("the day is the day of the ad account, as in the Manager — not the time of the reader", () => {
    desenhar([
      row("Meia-noite em SP", "2024-01-10T00:00:00-0300"),
      row("Fim do dia em Tóquio", "2024-01-10T23:59:59+0900"),
    ]);

    expect(startOf("Meia-noite em SP")).toBe("10/01/2024");
    expect(startOf("Fim do dia em Tóquio")).toBe("10/01/2024");
  });

  it("illegible date or date outside the calendar becomes “—” instead of collapsing the table", () => {


    desenhar([
      row("Formato novo", "não é data"),
      row("Vazio", ""),
      row("Fevereiro 31", "2026-02-31T00:00:00+0000"),
      row("Mês 13", "2026-13-01T00:00:00+0000"),
    ]);

    expect(startOf("Formato novo")).toBe("—");
    expect(startOf("Vazio")).toBe("—");
    expect(startOf("Fevereiro 31")).toBe("—");
    expect(startOf("Mês 13")).toBe("—");
  });

  it("02/29 of a leap year is a real date", () => {
    desenhar([row("Bissexto", "2024-02-29T10:00:00-0300")]);

    expect(startOf("Bissexto")).toBe("29/02/2024");
  });

  it("in Spanish, the heading is translated and the date remains the same", () => {
    desenhar([row("Engagement", "2026-08-14T12:00:00+0000")], "es");

    expect(labels()[3]).toBe("Start");
    expect(startOf("Engagement")).toBe("14/08/2026");
  });
});
