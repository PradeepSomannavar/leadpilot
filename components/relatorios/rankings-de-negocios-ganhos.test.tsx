import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@/hooks/reports/useCommercialReport", () => ({
  useCommercialReport: vi.fn(),
}));

import { useCommercialReport } from "@/hooks/reports/useCommercialReport";
import type { RespostaDoRelatorioComercial } from "@/lib/relatorios/comercial";

import { RankingsDeNegociosGanhos } from "./rankings-de-negocios-ganhos";

const WINDOW = {
  de: "2026-09-01",
  ate: "2026-09-30",
  tz: "America/Sao_Paulo",
  from: "2026-09-01T03:00:00.000Z",
  to: "2026-10-01T03:00:00.000Z",
};

function report(patch: Partial<RespostaDoRelatorioComercial> = {}): RespostaDoRelatorioComercial {
  return {
    janela: WINDOW,
    padrao: true,
    moeda: "BRL",
    negocios_ganhos: 0,
    negocios_sem_valor: 0,
    tags: [],
    total_etiquetagens: 0,
    clientes: [],
    negocios_sem_contato: 0,
    excluidos: { outra_moeda: 0, sem_data_de_ganho: 0 },
    sem_dados: true,
    motivo: "nenhum_negocio_ganho_no_periodo",
    truncado: false,
    nota: null,
    contatos: {},
    ...patch,
  };
}

function reply(payload: RespostaDoRelatorioComercial) {
  vi.mocked(useCommercialReport).mockReturnValue({
    data: { data: payload },
    isLoading: false,
    isError: false,
  } as never);
}

function withoutButtonThatChangesData() {
  const forbiddenItems = /adicionar|novo|nova|salvar|editar|excluir|apagar|exportar|importar/i;
  const labels = screen
    .queryAllByRole("button")
    .map((b) => b.textContent ?? "")
    .filter((text) => forbiddenItems.test(text));
  expect(labels).toEqual([]);
}

beforeEach(() => {
  vi.clearAllMocks();
});

const PERIOD = { de: "2026-09-01", ate: "2026-09-30" };

describe("Won-deal rankings", () => {
  it("Empty period reports no won deals without rendering zeros", () => {
    reply(report());
    render(<RankingsDeNegociosGanhos {...PERIOD} />);

    expect(screen.getByText("No deals won in the period.")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText("Top-selling tags")).toBeNull();
    withoutButtonThatChangesData();
  });

  it("Reads the period provided by the screen and has no separate selector", () => {
    reply(report());
    render(<RankingsDeNegociosGanhos de="2026-01-05" ate="2026-01-20" />);

    expect(vi.mocked(useCommercialReport)).toHaveBeenLastCalledWith({
      de: "2026-01-05",
      ate: "2026-01-20",
    });
    expect(document.querySelector('input[type="date"]')).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("With data, shows both rankings and the customer name without its own sales total", () => {
    reply(
      report({
        sem_dados: false,
        motivo: null,
        negocios_ganhos: 2,
        tags: [
          { tag: "plano", centavos: 100_000, negocios: 1 },
          { tag: "setup", centavos: 50_000, negocios: 1 },
        ],
        total_etiquetagens: 2,
        clientes: [{ contact_id: "c1", centavos: 150_000, negocios: 2 }],
        contatos: { c1: { id: "c1", display_name: "Ana", name: "Ana", phone_number: null } },
      }),
    );

    render(<RankingsDeNegociosGanhos {...PERIOD} />);

    expect(screen.queryByText("Faturamento do período")).toBeNull();
    expect(screen.getByText("Top-selling tags")).toBeTruthy();
    expect(screen.getByText("Top-buying customers")).toBeTruthy();
    expect(screen.getByText("plano")).toBeTruthy();
    expect(screen.getByText("Ana")).toBeTruthy();
    withoutButtonThatChangesData();
  });

  it("Declares what was excluded instead of hiding it", () => {
    reply(
      report({
        sem_dados: false,
        motivo: null,
        negocios_ganhos: 1,
        negocios_sem_valor: 1,
        excluidos: { outra_moeda: 2, sem_data_de_ganho: 3 },
      }),
    );

    render(<RankingsDeNegociosGanhos {...PERIOD} />);

    const list = screen.getByRole("list");
    expect(list.textContent).toContain("deal(s) in another currency were left out:");
    expect(list.textContent).toContain("won deal(s) without a close date aren't included in any period slice.");
    expect(list.textContent).toContain("without a value filled in");
  });
});
