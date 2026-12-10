
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { PipelineForecast } from "@/hooks/metrics/useForecastPipeline";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

let data: PipelineForecast;
vi.mock("@/hooks/metrics/useForecastPipeline", () => ({
  usePipelineForecast: () => ({ data: data, isLoading: false, isError: false }),
}));

import { ForecastPanel } from "@/app/app/metrics/_components/ForecastPanel";


const withoutNbsp = (s: string) => s.replace(/[\u00A0\u202F]/g, " ");


function bucketOf(
  moeda: string,
  uniqueBruto: number,
  uniquePonderado: number,
  mensalBruto = 0,
  mensalPonderado = 0,
) {
  return {
    moeda,
    bruto_cents: uniqueBruto,
    ponderado_cents: uniquePonderado,
    n: 2,
    unico: { bruto_cents: uniqueBruto, ponderado_cents: uniquePonderado },
    recorrente_mensal: { bruto_cents: mensalBruto, ponderado_cents: mensalPonderado },
  };
}

function previsao(bucket: ReturnType<typeof bucketOf>): PipelineForecast {
  return {
    pipeline_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    fonte: "etapa",
    meses: [{ ...bucket, mes: "2026-10" }],
    totais: [bucket],
    sem_data: [bucket],
    sem_probabilidade: [bucket],
    recorrencia_nao_mensal: [],
  };
}

const celulasOf = (textDoMonth: string) => {
  const row = screen.getByText(textDoMonth).closest("tr");
  return Array.from(row?.querySelectorAll("td") ?? []).map((td) =>
    withoutNbsp(td.textContent ?? ""),
  );
};

describe("forecast dashboard in Metrics", () => {
  it("⭐ in Guarani: ₲250,000 gross and ₲125,000 weighted, not a hundred times more", () => {


    data = previsao(bucketOf("PYG", 25_000_000, 12_500_000, 5_000_000, 2_500_000));
    render(<ForecastPanel />);

    expect(celulasOf("2026-10")).toEqual([
      "2026-10",
      "PYG",
      "Gs. 125.000",
      "Gs. 250.000",
      "Gs. 25.000",
      "Gs. 50.000",
      "2",
    ]);



    const text = withoutNbsp(document.body.textContent ?? "");
    expect(text).toContain(
      "PYG: Gs. 125.000 · gross Gs. 250.000 · 2 deals · monthly recurring: Weighted Gs. 25.000 · Gross Gs. 50.000",
    );
    expect(text).toContain("PYG: Gs. 250.000 · 2 deals");
    expect(text).not.toContain("12.500.000");
    expect(text).not.toContain("25.000.000");
  });

  it("⭐ the two installments are SIDE BY SIDE by month and currency, and the sum does not appear", () => {

    data = previsao(bucketOf("BRL", 300_000, 150_000, 50_000, 25_000));
    render(<ForecastPanel />);

    expect(celulasOf("2026-10")).toEqual([
      "2026-10",
      "BRL",
      "R$ 1.500,00",
      "R$ 3.000,00",
      "R$ 250,00",
      "R$ 500,00",
      "2",
    ]);

    const text = withoutNbsp(document.body.textContent ?? "");
    expect(text).toContain("One-time value");
    expect(text).toContain("New recurring (monthly)");

    expect(text).not.toContain("R$ 3.500,00");
    expect(text).not.toContain("R$ 1.750,00");
  });

  it("in real it continues to come out in real, with cents", () => {
    data = previsao(bucketOf("BRL", 24_990, 12_495));
    render(<ForecastPanel />);

    const text = withoutNbsp(document.body.textContent ?? "");
    expect(text).toContain("BRL: R$ 124,95 · gross R$ 249,90 · 2 deals");
  });

  it("recurrence that is not monthly appears separately, with the value — it does not become a monthly installment", () => {
    data = {
      ...previsao(bucketOf("BRL", 100_000, 50_000)),
      recorrencia_nao_mensal: [{ moeda: "BRL", bruto_cents: 120_000, ponderado_cents: 60_000, n: 1 }],
    };
    render(<ForecastPanel />);

    const text = withoutNbsp(document.body.textContent ?? "");
    expect(text).toContain("Non-monthly recurring — not included in the monthly projection");
    expect(text).toContain("BRL: R$ 1.200,00 · 1 deals");
  });

  it("⭐ prediction of a cut notifies on the screen (#4322); the complete one does not receive a warning", () => {
    data = { ...previsao(bucketOf("BRL", 100_000, 50_000)), truncado: true };
    const { unmount } = render(<ForecastPanel />);
    expect(screen.getByTestId("previsao-truncada").textContent).toContain(
      "The values below are partial.",
    );
    unmount();

    data = previsao(bucketOf("BRL", 100_000, 50_000));
    render(<ForecastPanel />);
    expect(screen.queryByTestId("previsao-truncada")).toBeNull();
  });
});
