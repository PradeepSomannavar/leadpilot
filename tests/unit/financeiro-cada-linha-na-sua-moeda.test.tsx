import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

import { LedgerEntryList, type LedgerEntry } from "@/app/app/faturamento/_lancamentos";
import { Recurrences, type Recurrence } from "@/app/app/settings/tenant/financeiro/_recorrencias";


const withoutNbsp = (s: string) => s.replace(/[  ]/g, " ");

function launch(id: string, currency: string, description: string): LedgerEntry {
  return {
    id,
    direction: "in",
    amount_cents: 5000,
    currency,
    description,
    entry_date: "2026-01-10",
    status: "paid",
    origin: "manual",
  };
}

function recurrence(id: string, currency: string, name: string): Recurrence {
  return {
    id,
    name,
    account_id: "aaaaaaaa-0000-4000-8000-000000000001",
    direction: "out",
    amount_cents: 5000,
    currency,
    day_of_month: 5,
  };
}

function rowOf(text: string): string {
  const target = screen.getByText(text, { exact: false });
  return withoutNbsp(target.closest("tr, li")?.textContent ?? "");
}

describe("period releases", () => {
  const build = () =>
    render(
      <LedgerEntryList
        lancamentos={[
          launch("l-brl", "BRL", "Aluguel da sala"),
          launch("l-eur", "EUR", "Material importado"),
        ]}
        contas={[]}


        moeda="BRL"
        podeLancar={false}
        onCriar={vi.fn()}
        onPagar={vi.fn()}
        onRemover={vi.fn()}
      />,
    );

  it("the launch in real comes out in real", () => {
    build();
    expect(rowOf("Aluguel da sala")).toContain("+R$ 50,00");
  });

  it("the euro launch comes out in euros, not in reais", () => {
    build();
    const row = rowOf("Material importado");
    expect(row).toContain("+50,00 €");
    expect(row).not.toContain("R$");
  });
});

describe("recurring releases", () => {
  const build = () =>
    render(
      <Recurrences
        recorrencias={[
          recurrence("r-brl", "BRL", "Rent"),
          recurrence("r-eur", "EUR", "Licença anual"),
        ]}
        contas={[]}
        podeEditar={false}
        carregando={false}
        onCriar={vi.fn()}
        onEditar={vi.fn()}
        onInativar={vi.fn()}
      />,
    );

  it("the recurrence in real comes out in real", () => {
    build();
    expect(rowOf("Rent ·")).toContain("R$ 50,00");
  });

  it("the return in euros comes out in euros, not in reais", () => {
    build();
    const row = rowOf("Licença anual");
    expect(row).toContain("50,00 €");
    expect(row).not.toContain("R$");
  });
});
