
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

import { CustomerServiceWithoutOrderTickets, type PendingOrder } from "@/app/app/comandas/_pendentes";
import { applyFilters } from "@/lib/kanban/filters";
import type { Lead } from "@/lib/types/leads";


const withoutNbsp = (s: string) => s.replace(/[  ]/g, " ");

function pending(over: Partial<PendingOrder>): PendingOrder {
  return {
    appointment_id: "11111111-1111-4111-8111-111111111111",
    title: "Support",
    starts_at: "2026-09-01T10:00:00Z",
    contact_id: null,
    service_name: "Corte",
    suggested_price_cents: null,
    ...over,
  };
}

function build(pendingLocal: PendingOrder[], moeda = "BRL") {
  return render(
    <CustomerServiceWithoutOrderTickets
      pendentes={pendingLocal}
      formas={[{ id: "f1", name: "Pix", account_id: "acc1" }]}
      podeLancar
      pendenteDeEnvio={false}
      moeda={moeda}
      onFaturar={() => {}}
    />,
  );
}

function mark(...ids: string[]) {
  for (const id of ids) fireEvent.click(screen.getByTestId(`pendente-${id}`));
}

const buttonInvoice = () => screen.getByTestId("faturar-lote");

function lead(over: Partial<Lead>): Lead {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    organization_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    pipeline_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    stage_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    title: "Deal",
    description: null,
    contact_id: null,
    value_cents: 0,
    currency: "BRL",
    owner_user_id: null,
    owner_agent_id: null,
    owner_kind: null,
    status: "open",
    tags: [],
    position_in_stage: 1000,
    created_at: "2026-09-01T12:00:00Z",
    updated_at: "2026-09-01T12:00:00Z",
    ...over,
  } as unknown as Lead;
}

describe("uncommanded services — the total per currency", () => {
  it("⭐ two coins come out side by side, with no invented number", () => {
    build([
      pending({ appointment_id: "a1", suggested_price_cents: 500_000 }),
      pending({
        appointment_id: "a2",
        suggested_price_cents: 500_000,
        currency: "EUR",
      }),
    ]);
    mark("a1", "a2");

    const text = withoutNbsp(buttonInvoice().textContent ?? "");
    expect(text).toContain("R$ 5.000,00 + 5000,00 €");

    expect(text).not.toContain("R$ 10.000,00");

    expect(screen.getByText((t) => withoutNbsp(t) === "5000,00 €")).toBeTruthy();
  });

  it("control — with just one currency, the total remains as it is today", () => {
    build([
      pending({ appointment_id: "b1", suggested_price_cents: 500_000 }),
      pending({ appointment_id: "b2", suggested_price_cents: 500_000 }),
    ]);
    mark("b1", "b2");

    const text = withoutNbsp(buttonInvoice().textContent ?? "");
    expect(text).toContain("R$ 10.000,00");
    expect(text).not.toContain("+");
  });
});

describe("funnel value filter — only compares within the threshold currency", () => {
  it("⭐ does not compare cents of currency different from the limit", () => {
    const leads = [
      lead({ id: "brl", currency: "BRL", value_cents: 500_000 }),
      lead({ id: "eur", currency: "EUR", value_cents: 500_000 }),


      lead({ id: "sem-moeda", currency: null, value_cents: 500_000 }),
    ];

    const out = applyFilters(leads, {
      valueCentsMin: 100_000,
      valueCurrency: "BRL",
    });

    expect(out.map((l) => l.id)).toEqual(["brl", "sem-moeda"]);
  });

  it("control — in a one-currency organization only the filter remains the same", () => {
    const leads = [
      lead({ id: "alto", currency: "BRL", value_cents: 500_000 }),
      lead({ id: "baixo", currency: "BRL", value_cents: 50_000 }),
      lead({ id: "velho", currency: null, value_cents: 200_000 }),
    ];

    const inside = applyFilters(leads, {
      valueCentsMin: 100_000,
      valueCentsMax: 1_000_000,
      valueCurrency: "BRL",
    });

    expect(inside.map((l) => l.id)).toEqual(["alto", "velho"]);
  });
});

describe("organization in another currency — the line without currency wears that of the organization", () => {
  it("The non-currency pendant comes out in the organization's currency, never in reais", () => {
    build([pending({ appointment_id: "e1", suggested_price_cents: 500_000 })], "EUR");
    mark("e1");
    const text = withoutNbsp(buttonInvoice().textContent ?? "");
    expect(text).toContain("5000,00 €");
    expect(text).not.toContain("R$");
    expect(screen.getAllByText((t) => withoutNbsp(t) === "5000,00 €").length).toBeGreaterThan(0);
  });
});
