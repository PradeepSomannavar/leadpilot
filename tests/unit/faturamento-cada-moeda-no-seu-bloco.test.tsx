import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

import { Faturamento } from "@/app/app/faturamento/_client";
import { apiClient } from "@/lib/api/client";


const withoutNbsp = (s: string) => s.replace(/[  ]/g, " ");

const ANA = "aaaaaaaa-0000-4000-8000-000000000001";
const CUSTOMER = "cccccccc-0000-4000-8000-000000000001";

function totals(o: {
  entradas: number;
  saidas: number;
  comandas: number;
  faturado: number;
  forma: string;
  comissao: number;
}) {
  return {
    entradas_cents: o.entradas,
    saidas_cents: o.saidas,
    saldo_cents: o.entradas - o.saidas,
    comandas_finalizadas: o.comandas,
    comandas_estornadas: 0,
    faturado_cents: o.faturado,
    ticket_medio_cents: o.comandas ? o.faturado / o.comandas : 0,
    por_forma: o.comandas
      ? [{ nome: o.forma, quantidade: o.comandas, total_cents: o.faturado }]
      : [],
    por_profissional: o.comandas
      ? [{ attendant_user_id: ANA, itens: o.comandas, comissao_cents: o.comissao }]
      : [],
    por_servico: o.comandas
      ? [{ nome: "Corte", quantidade: o.comandas, total_cents: o.faturado }]
      : [],
    por_cliente: o.comandas
      ? [{ contact_id: CUSTOMER, comandas: o.comandas, total_cents: o.faturado }]
      : [],
  };
}

const REAL = totals({
  entradas: 15000,
  saidas: 3000,
  comandas: 2,
  faturado: 15000,
  forma: "Pix",
  comissao: 1500,
});
const EURO = totals({
  entradas: 20000,
  saidas: 0,
  comandas: 1,
  faturado: 20000,
  forma: "Cartão",
  comissao: 2000,
});
const EMPTY = totals({ entradas: 0, saidas: 0, comandas: 0, faturado: 0, forma: "", comissao: 0 });


const MISTURADO = {
  entradas_cents: 35000,
  saidas_cents: 3000,
  saldo_cents: 32000,
  comandas_finalizadas: 3,
  comandas_estornadas: 0,
  faturado_cents: 35000,
  ticket_medio_cents: 35000 / 3,
  por_forma: [
    { nome: "Cartão", quantidade: 1, total_cents: 20000 },
    { nome: "Pix", quantidade: 2, total_cents: 15000 },
  ],
  por_profissional: [{ attendant_user_id: ANA, itens: 3, comissao_cents: 3500 }],
  por_servico: [{ nome: "Corte", quantidade: 3, total_cents: 35000 }],
  por_cliente: [{ contact_id: CUSTOMER, comandas: 3, total_cents: 35000 }],
};

function responder(report: object) {
  vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
    if (url.startsWith("/api/v1/reports/financeiro")) {
      return { data: { de: "2026-01-01", ate: "2026-01-31", ...report } };
    }
    if (url.startsWith("/api/v1/team/assignable")) {
      return { data: [{ user_id: ANA, full_name: "Ana", role: "agent" }] };
    }

    if (url.startsWith("/api/v1/reports/comercial")) return { data: { sem_dados: true } };
    if (url.startsWith("/api/v1/contacts")) {
      return { data: [{ id: CUSTOMER, display_name: "Cliente Um", name: null }] };
    }
    return { data: [] };
  });
}

function build(moedaOfOrg = "BRL") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <Faturamento podeLancar={false} moedaDaOrg={moedaOfOrg} />
    </QueryClientProvider>,
  );
}


function card(where: HTMLElement, titulo: string): string {
  const label = within(where).getByText(titulo);
  return withoutNbsp(label.parentElement?.textContent ?? "").replace(titulo, "");
}

beforeEach(() => {
  vi.mocked(apiClient.get).mockReset();
});

describe("billing with ONE currency — the same screen as before", () => {
  it("in real, the values come out in real and there is no block or currency title", async () => {
    responder({ ...REAL, por_moeda: { BRL: REAL } });
    build();
    await screen.findByTestId("resumo-de-comandas");

    expect(card(document.body, "In")).toBe("R$ 150,00");
    expect(card(document.body, "Balance")).toBe("R$ 120,00");
    expect(card(document.body, "Average ticket")).toBe("R$ 75,00");
    expect(withoutNbsp(screen.getByTestId("resumo-de-comandas").textContent ?? "")).toContain(
      "R$ 150,00 billed",
    );
    expect(screen.queryByTestId("bloco-BRL")).toBeNull();
    expect(
      screen.queryByText("Different currencies aren't added together: each one has its own block."),
    ).toBeNull();
  });

  it("empty period in an organization in real shows R$0.00, as always", async () => {
    responder({ ...EMPTY, por_moeda: {} });
    build("BRL");
    await screen.findByTestId("resumo-de-comandas");

    expect(card(document.body, "In")).toBe("R$ 0,00");
    expect(card(document.body, "Average ticket")).toBe("R$ 0,00");
  });

  it("only in euros, the values are in euros — and none in reais", async () => {
    responder({ ...EURO, por_moeda: { EUR: EURO } });
    build("BRL");
    await screen.findByTestId("resumo-de-comandas");

    expect(card(document.body, "In")).toBe("200,00 €");
    expect(card(document.body, "Average ticket")).toBe("200,00 €");
    expect(withoutNbsp(document.body.textContent ?? "")).not.toContain("R$");
  });
});

describe("billing with TWO currencies — one block for each, nothing added", () => {
  it("real and euro are in separate blocks, and the invented R$350.00 does not appear", async () => {
    responder({ ...MISTURADO, por_moeda: { BRL: REAL, EUR: EURO } });
    build();
    const real = await screen.findByTestId("bloco-BRL");
    const euro = screen.getByTestId("bloco-EUR");

    expect(
      screen.getByText("Different currencies aren't added together: each one has its own block."),
    ).toBeTruthy();
    expect(card(real, "In")).toBe("R$ 150,00");
    expect(card(real, "Average ticket")).toBe("R$ 75,00");
    expect(card(euro, "In")).toBe("200,00 €");
    expect(card(euro, "Average ticket")).toBe("200,00 €");
    expect(withoutNbsp(within(euro).getByText("Ana").parentElement?.textContent ?? "")).toContain(
      "20,00 €",
    );

    const everything = withoutNbsp(document.body.textContent ?? "");
    expect(everything).not.toContain("350,00");
    expect(everything).not.toContain("116,67");
  });

  it("the percentage of each form is based on the invoice of the currency itself", async () => {
    responder({ ...MISTURADO, por_moeda: { BRL: REAL, EUR: EURO } });
    build();
    const real = await screen.findByTestId("bloco-BRL");


    const pix = within(real).getByText("Pix").closest("tr");
    expect(pix?.textContent).toContain("100%");
    expect(pix?.textContent).not.toContain("43%");
  });

  it("the organization's currency comes first; without it in the list, alphabetical order", async () => {
    responder({ ...MISTURADO, por_moeda: { BRL: REAL, EUR: EURO } });
    const { unmount } = build("EUR");
    await screen.findByTestId("bloco-EUR");
    const order = () =>
      [...document.querySelectorAll('[data-testid^="bloco-"]')].map((b) =>
        b.getAttribute("data-testid"),
      );
    expect(order()).toEqual(["bloco-EUR", "bloco-BRL"]);
    unmount();

    responder({ ...MISTURADO, por_moeda: { EUR: EURO, BRL: REAL } });
    build("USD");
    await screen.findByTestId("bloco-BRL");
    expect(order()).toEqual(["bloco-BRL", "bloco-EUR"]);
  });
});
