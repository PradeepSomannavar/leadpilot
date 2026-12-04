import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

import { ListaDeLancamentos, type Lancamento } from "@/app/app/faturamento/_lancamentos";

afterEach(cleanup);

const PENDING: Lancamento = {
  id: "l-pendente",
  direction: "out",
  amount_cents: 12000,
  currency: "BRL",
  description: "Aluguel da sala",
  entry_date: "2026-10-10",
  status: "pending",
  origin: "manual",
};

const TARGET_OF_DEDO = ["max-md:inline-flex", "max-md:min-h-11", "max-md:min-w-11"];

describe("pay and remove on mobile", () => {
  it("the two pending launch buttons have 44px of floor below md", () => {
    render(
      <ListaDeLancamentos
        lancamentos={[PENDING]}
        contas={[]}
        moeda="BRL"
        podeLancar
        onCriar={vi.fn()}
        onPagar={vi.fn()}
        onRemover={vi.fn()}
      />,
    );

    const pay = screen.getByTestId("pagar-l-pendente");
    const remove = screen.getByRole("button", { name: "Remove entry" });
    for (const button of [pay, remove]) {
      for (const classValue of TARGET_OF_DEDO) {
        expect(button.classList.contains(classValue), `${button.textContent} sem ${classValue}`).toBe(true);
      }
    }

    expect(pay).not.toBe(remove);
    expect(remove.classList.contains("ml-2")).toBe(true);
  });
});
