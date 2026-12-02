import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

import { Faturamento } from "@/app/app/faturamento/_client";
import { apiClient } from "@/lib/api/client";
import type { RespostaDoRelatorioComercial } from "@/lib/relatorios/comercial";

const FINANCIAL = "/api/v1/reports/financeiro";
const SALES = "/api/v1/reports/comercial";

const RANKINGS: RespostaDoRelatorioComercial = {
  janela: {
    de: "2026-01-01",
    ate: "2026-01-31",
    tz: "America/Sao_Paulo",
    from: "2026-01-01T03:00:00.000Z",
    to: "2026-02-01T03:00:00.000Z",
  },
  padrao: false,
  moeda: "BRL",
  negocios_ganhos: 1,
  negocios_sem_valor: 0,
  tags: [{ tag: "plano", centavos: 50_000, negocios: 1 }],
  total_etiquetagens: 1,
  clientes: [{ contact_id: "c1", centavos: 50_000, negocios: 1 }],
  negocios_sem_contato: 0,
  excluidos: { outra_moeda: 0, sem_data_de_ganho: 0 },
  sem_dados: false,
  motivo: null,
  truncado: false,
  nota: null,
  contatos: { c1: { id: "c1", display_name: "Ana", name: "Ana", phone_number: null } },
};

const FINANCIAL_EMPTY = {
  de: "2026-01-01",
  ate: "2026-01-31",
  entradas_cents: 0,
  saidas_cents: 0,
  saldo_cents: 0,
  comandas_finalizadas: 0,
  comandas_estornadas: 0,
  faturado_cents: 0,
  ticket_medio_cents: 0,
  por_forma: [],
  por_profissional: [],
  por_servico: [],
  por_cliente: [],
};


function lastPeriodOrder(route: string): string | undefined {
  const orders = vi
    .mocked(apiClient.get)
    .mock.calls.map((call) => String(call[0]))
    .filter((url) => url.startsWith(`${route}?`));
  return orders[orders.length - 1]?.slice(route.length + 1);
}

beforeEach(() => {
  vi.mocked(apiClient.get).mockReset();
  vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
    if (url.startsWith(SALES)) return { data: RANKINGS };
    if (url.startsWith(FINANCIAL)) return { data: FINANCIAL_EMPTY };
    return { data: [] };
  });
});

describe("revenue — won business rankings follow the screen period", () => {
  it("both blocks appear on the Billing screen, orders with the same reporting period", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <Faturamento podeLancar={false} moedaDaOrg="BRL" />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Top-selling tags")).toBeTruthy();
    expect(screen.getByText("Top-buying customers")).toBeTruthy();
    expect(screen.getByText("plano")).toBeTruthy();

    expect(screen.queryByText("Faturamento do período")).toBeNull();


    expect(lastPeriodOrder(SALES)).toBeTruthy();
    expect(lastPeriodOrder(SALES)).toBe(lastPeriodOrder(FINANCIAL));


    fireEvent.change(screen.getByTestId("periodo-de"), { target: { value: "2026-01-05" } });
    fireEvent.change(screen.getByTestId("periodo-ate"), { target: { value: "2026-01-20" } });

    await waitFor(() =>
      expect(lastPeriodOrder(SALES)).toBe("de=2026-01-05&ate=2026-01-20"),
    );
    await waitFor(() =>
      expect(lastPeriodOrder(FINANCIAL)).toBe("de=2026-01-05&ate=2026-01-20"),
    );
  });
});
