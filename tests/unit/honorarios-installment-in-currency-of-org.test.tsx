import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const spy = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));

vi.mock("@/lib/api/client", () => ({ apiClient: { get: spy.get, post: spy.post } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useLanguageTag: () => "pt-BR" }));


vi.mock("@/hooks/auth/AuthProvider", () => ({ useActiveOrgCurrency: () => "USD" }));

import { Installments } from "@/app/app/honorarios/_parcelas";

const CONTRACT = "55555555-5555-4555-8555-555555555555";


const withoutNbsp = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");

function build(parcelas: unknown[]) {
  spy.get.mockImplementation(async (url: string) => {
    if (url.includes("/parcelas")) return { data: parcelas };
    return { data: [] };
  });

  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const involve = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );

  return render(<Installments contratoId={CONTRACT} podeGerenciar={false} />, {
    wrapper: involve,
  });
}

function installment(id: string, currency: string, value_cents: number, expiration: string) {
  return {
    id,
    contrato_id: CONTRACT,
    numero: 1,
    vencimento: expiration,
    valor_cents: value_cents,
    currency,
    financial_entry_id: null,
    status: "pendente",
  };
}

beforeEach(() => vi.clearAllMocks());

describe("installments of fees on screen", () => {
  it("the dollar installment comes out in dollars, not in reais", async () => {
    build([installment("p-usd", "USD", 130000, "2026-11-10")]);

    const row = withoutNbsp((await screen.findByText("$1,300.00", { exact: false })).closest("tr")!.textContent ?? "");
    expect(row).toContain("$1,300.00");
    expect(row).not.toContain("R$");
  });

  it("the installment in reais continues to come out in reais — nothing changes", async () => {
    build([installment("p-brl", "BRL", 50000, "2026-11-10")]);

    const row = withoutNbsp((await screen.findByText("R$ 500,00", { exact: false })).closest("tr")!.textContent ?? "");
    expect(row).toContain("R$ 500,00");
  });
});
