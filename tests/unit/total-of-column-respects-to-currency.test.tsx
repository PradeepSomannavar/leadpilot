
import { render, screen } from "@testing-library/react";
import { DragDropContext } from "@hello-pangea/dnd";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/components/kanban/KanbanCard", () => ({
  KanbanCard: ({ lead }: { lead: { id: string } }) => <div data-testid={`cartao-${lead.id}`} />,
}));

import { StageColumn } from "@/components/kanban/StageColumn";
import type { Lead } from "@/lib/types/leads";
import type { Stage } from "@/lib/kanban/types";


const withoutNbsp = (s: string) => s.replace(/[  ]/g, " ");

const stageLocal = {
  id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  pipeline_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  name: "In negotiation",
  position: 1,
  color: null,
} as unknown as Stage;

function lead(over: Partial<Lead>): Lead {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    organization_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    pipeline_id: stageLocal.pipeline_id,
    stage_id: stageLocal.id,
    title: "Deal",
    description: null,
    contact_id: null,
    value_cents: 24990,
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

function build(leads: Lead[], stage: Stage = stageLocal) {
  return render(
    <DragDropContext onDragEnd={() => {}}>
      <StageColumn stage={stage} leads={leads} pipelineId={stageLocal.pipeline_id} />
    </DragDropContext>,
  );
}

describe("funnel column total", () => {
  it("write the total in the currency of the column leads", () => {
    build([lead({ id: "l1", currency: "MXN", value_cents: 24990 })]);

    const total = screen.getByText((text) => withoutNbsp(text).includes("249.90"));
    expect(withoutNbsp(total.textContent ?? "")).toBe("$249.90");


    expect(document.body.textContent).not.toContain("R$");
  });

  it("in real it continues to come out in real", () => {
    build([lead({ id: "l2", currency: "BRL", value_cents: 24990 })]);

    const total = screen.getByText((text) => withoutNbsp(text).includes("249,90"));
    expect(withoutNbsp(total.textContent ?? "")).toBe("R$ 249,90");
  });

  it("⭐ in Guarani sums right: two orders of ₲125,000 give ₲250,000, not Gs. 25,000,000", () => {
    build([
      lead({ id: "p1", currency: "PYG", value_cents: 12_500_000 }),
      lead({ id: "p2", currency: "PYG", value_cents: 12_500_000 }),
    ]);

    const total = screen.getByText((text) => withoutNbsp(text).includes("Gs."));
    expect(withoutNbsp(total.textContent ?? "")).toBe("Gs. 250.000");
  });

  it("⭐ in Guarani the weighting of the calibrated step uses the same ruler as the total", () => {


    build(
      [
        lead({ id: "g1", currency: "PYG", value_cents: 12_500_000 }),
        lead({ id: "g2", currency: "PYG", value_cents: 12_500_000 }),
      ],
      { ...stageLocal, win_probability: 50 } as Stage,
    );

    const ponderado = screen.getByText((text) => withoutNbsp(text).includes("ponderado"));
    expect(withoutNbsp(ponderado.textContent ?? "")).toBe("· ponderado Gs. 125.000");
    expect(withoutNbsp(ponderado.parentElement?.textContent ?? "")).toBe(
      "Gs. 250.000· ponderado Gs. 125.000",
    );
  });

  it("lead with no value does not enter the total or include its currency", () => {
    build([
      lead({ id: "l3", currency: "BRL", value_cents: null }),
      lead({ id: "l4", currency: "USD", value_cents: 10000 }),
    ]);

    const total = screen.getByText((text) => withoutNbsp(text).includes("100.00"));
    expect(withoutNbsp(total.textContent ?? "")).toBe("$100.00");

    expect(document.body.textContent).not.toContain("R$");
    expect(document.body.textContent).not.toContain(" + ");
  });

  it("⭐ two coins: two totals side by side, never added together", () => {

    build([
      lead({ id: "d1", currency: "BRL", value_cents: 500_000 }),
      lead({ id: "d2", currency: "EUR", value_cents: 500_000 }),
    ]);

    const total = screen.getByText((text) => withoutNbsp(text).includes("5.000,00"));

    expect(withoutNbsp(total.textContent ?? "")).toBe("R$ 5.000,00 + 5000,00 €");
    expect(withoutNbsp(document.body.textContent ?? "")).not.toMatch(/10[. ]000/);
  });

  it("the coin with the most deals comes first, even if it is not the one on the first card", () => {
    build([
      lead({ id: "o1", currency: "BRL", value_cents: 100_000 }),
      lead({ id: "o2", currency: "EUR", value_cents: 300_000 }),
      lead({ id: "o3", currency: "EUR", value_cents: 200_000 }),
    ]);

    const total = screen.getByText((text) => withoutNbsp(text).includes("1.000,00"));
    expect(withoutNbsp(total.textContent ?? "")).toBe("5000,00 € + R$ 1.000,00");
  });

  it("counts trades, does not add values: the currency with the most trades comes first even though it is worth less", () => {
    build([
      lead({ id: "c1", currency: "EUR", value_cents: 900_000 }),
      lead({ id: "c2", currency: "BRL", value_cents: 10_000 }),
      lead({ id: "c3", currency: "BRL", value_cents: 10_000 }),
      lead({ id: "c4", currency: "BRL", value_cents: 10_000 }),
    ]);

    const total = screen.getByText((text) => withoutNbsp(text).includes("300,00"));
    expect(withoutNbsp(total.textContent ?? "")).toBe("R$ 300,00 + 9000,00 €");
  });

  it("tie in number of trades falls in code alphabetical order", () => {


    build([
      lead({ id: "e1", currency: "USD", value_cents: 20_000 }),
      lead({ id: "e2", currency: "BRL", value_cents: 10_000 }),
    ]);

    const total = screen.getByText((text) => withoutNbsp(text).includes("100,00"));
    expect(withoutNbsp(total.textContent ?? "")).toBe("R$ 100,00 + $200.00");
  });

  it("⭐ peso and dollar write '$': each total takes the currency code", () => {

    build([
      lead({ id: "m1", currency: "MXN", value_cents: 150_000 }),
      lead({ id: "m2", currency: "USD", value_cents: 10_000 }),
    ]);

    const total = screen.getByText((text) => withoutNbsp(text).includes("1,500.00"));
    expect(withoutNbsp(total.textContent ?? "")).toBe("$1,500.00 MXN + $100.00 USD");
  });

  it("⭐ the weighted with two currencies separates equally, in the same order as the total", () => {
    build(
      [
        lead({ id: "w1", currency: "EUR", value_cents: 10_000 }),
        lead({ id: "w2", currency: "EUR", value_cents: 10_000 }),
        lead({ id: "w3", currency: "EUR", value_cents: 10_000 }),
        lead({ id: "w4", currency: "BRL", value_cents: 900_000 }),
      ],
      { ...stageLocal, win_probability: 50 } as Stage,
    );

    const ponderado = screen.getByText((text) => withoutNbsp(text).includes("ponderado"));
    expect(withoutNbsp(ponderado.textContent ?? "")).toBe("· ponderado 150,00 € + R$ 4.500,00");
    expect(withoutNbsp(ponderado.parentElement?.textContent ?? "")).toBe(
      "300,00 € + R$ 9.000,00· ponderado 150,00 € + R$ 4.500,00",
    );
  });

  it("column without any value does not show the total range", () => {
    build([
      lead({ id: "v1", currency: "BRL", value_cents: null }),
      lead({ id: "v2", currency: "EUR", value_cents: null }),
    ]);

    expect(document.body.textContent).not.toContain("R$");
    expect(document.body.textContent).not.toContain("€");
  });
});
