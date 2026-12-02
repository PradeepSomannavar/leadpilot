import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CalendarioDoFunil } from "@/components/kanban/CalendarioDoFunil";
import { diasDoNegocio, negociosPorDia } from "@/lib/kanban/calendario-do-funil";
import type { Pipeline, Stage } from "@/lib/kanban/types";
import type { Lead } from "@/lib/types/leads";

// Polyfills that Radix Select requires and jsdom lacks (same pattern as
// app/app/pipelines/[id]/trocar-funil.test.tsx).
window.HTMLElement.prototype.scrollIntoView = vi.fn();
window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
window.HTMLElement.prototype.setPointerCapture = vi.fn();
window.HTMLElement.prototype.releasePointerCapture = vi.fn();



vi.mock("@/components/kanban/LeadDossier", () => ({
  LeadDossier: ({ lead }: { lead: Lead | null }) =>
    lead ? (
      <div data-testid="ficha-aberta">{lead.title}</div>
    ) : null,
}));

vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({ data: [] }),
}));

afterEach(() => cleanup());

const PIPELINE: Pipeline = {
  id: "p-2770",
  organization_id: "org-1",
  name: "Viagens",
  slug: "viagens",
  description: null,
  is_default: true,
  is_archived: false,
  position: 1,
  vocabulary: {},
  settings: {
    fields: [
      { key: "data_inicio", label: "Start date", type: "date" },
      { key: "data_fim", label: "End date", type: "date" },
    ],
  },
};

const STAGES: Stage[] = [
  {
    id: "etapa-1",
    organization_id: "org-1",
    pipeline_id: "p-2770",
    name: "Proposal",
    slug: "proposta",
    position: 1,
    color: null,
    is_won: false,
    is_lost: false,
    is_archived: false,
    expected_duration_hours: null,
  },
];

function deal(id: string, title: string, custom_fields: Record<string, unknown>): Lead {
  return {
    id,
    organization_id: "org-1",
    pipeline_id: "p-2770",
    stage_id: "etapa-1",
    contact_id: null,
    title,
    description: null,
    status: "open",
    lost_reason: null,
    position_in_stage: 1,
    value_cents: null,
    currency: null,
    owner_user_id: null,
    owner_kind: null,
    owner_agent_id: null,
    assigned_at: null,
    last_activity_at: null,
    stage_changed_at: null,
    expected_close_date: null,
    closed_at: null,
    source: "manual",
    source_metadata: {},
    external_id: null,
    custom_fields,
    tags: [],
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    created_by_user_id: null,
  };
}


function dayDozeOfMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-15`;
}

function dayOfToday(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate(),
  ).padStart(2, "0")}`;
}

function build(leads: Lead[]) {
  return render(
    <CalendarioDoFunil pipelineId={PIPELINE.id} pipeline={PIPELINE} stages={STAGES} leads={leads} />,
  );
}

describe("the month view", () => {
  it("puts the lead with start_date in the month in the right day cell", async () => {
    const day = dayDozeOfMonth();
    build([deal("l1", "Embarque da Silva", { data_inicio: day })]);

    const celula = screen.getByTestId(`calendario-dia-${day}`);
    expect(within(celula).getByText("Embarque da Silva")).toBeInTheDocument();
  });

  it("does not show the lead WITHOUT a date — it has no day in the grid", () => {
    const day = dayDozeOfMonth();
    build([
      deal("l1", "Embarque da Silva", { data_inicio: day }),
      deal("l2", "Sem data marcada", {}),
    ]);

    expect(screen.queryByText("Sem data marcada")).not.toBeInTheDocument();
    expect(screen.getByText("Embarque da Silva")).toBeInTheDocument();
  });

  it("shows a lead whose date falls in ANOTHER month only after navigating to it", async () => {
    const day = dayDozeOfMonth();
    build([deal("l1", "Embarque do mês que vem", { data_inicio: day })]);

    await userEvent.click(screen.getByTestId("calendario-proximo"));
    expect(screen.queryByText("Embarque do mês que vem")).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId("calendario-anterior"));
    expect(screen.getByText("Embarque do mês que vem")).toBeInTheDocument();
  });
});

describe("the week's vision", () => {
  it("shows the same thing and continues without inventing the undated", async () => {
    const today = dayOfToday();
    build([
      deal("l1", "Retorno de hoje", { data_inicio: today }),
      deal("l2", "Sem data marcada", {}),
    ]);

    await userEvent.click(screen.getByTestId("calendario-semana"));

    expect(screen.getByText("Retorno de hoje")).toBeInTheDocument();
    expect(screen.queryByText("Sem data marcada")).not.toBeInTheDocument();
    expect(screen.getByTestId("calendario-mes")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("calendario-semana")).toHaveAttribute("aria-pressed", "true");
  });
});

describe("choosing the date field", () => {
  it("changing the field changes the deals that appear", async () => {
    const day = dayDozeOfMonth();
    build([
      deal("l1", "Tem data de início", { data_inicio: day }),
      deal("l2", "Tem data de fim", { data_fim: day }),
    ]);


    expect(screen.getByText("Tem data de início")).toBeInTheDocument();
    expect(screen.queryByText("Tem data de fim")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("combobox", { name: "Date field" }));
    await userEvent.click(await screen.findByRole("option", { name: "End date" }));

    expect(screen.getByText("Tem data de fim")).toBeInTheDocument();
    expect(screen.queryByText("Tem data de início")).not.toBeInTheDocument();
  });
});

describe("click on the business", () => {
  it("open his file", async () => {
    const day = dayDozeOfMonth();
    build([deal("l1", "Embarque da Silva", { data_inicio: day })]);

    await userEvent.click(screen.getByTestId("calendario-negocio-l1"));

    expect(screen.getByTestId("ficha-aberta")).toHaveTextContent("Embarque da Silva");
  });
});

describe("the grouping by day", () => {
  it("takes the lead to the day of the date and ignores those who don't have a date", () => {
    const leads = [
      deal("l1", "Ida", { data_inicio: "2026-03-10" }),
      deal("l2", "Sem data", { descricao: "nada aqui" }),
      deal("l3", "Data inválida", { data_inicio: "2026-02-30" }),
    ];

    const byDay = negociosPorDia(leads, "data_inicio");

    expect(byDay.get("2026-03-10")?.map((l) => l.id)).toEqual(["l1"]);
    expect([...byDay.values()].flat().map((l) => l.id)).not.toContain("l2");
    expect([...byDay.values()].flat().map((l) => l.id)).not.toContain("l3");
  });

  it("with two fields, covers the entire range — and doesn't go backwards", () => {
    const ida = deal("l1", "Viagem", { data_inicio: "2026-03-10", data_fim: "2026-03-12" });
    const invertida = deal("l2", "Volta antes da ida", {
      data_inicio: "2026-03-20",
      data_fim: "2026-03-18",
    });

    expect(diasDoNegocio(ida, "data_inicio", "data_fim")).toEqual([
      "2026-03-10",
      "2026-03-11",
      "2026-03-12",
    ]);

    expect(diasDoNegocio(invertida, "data_inicio", "data_fim")).toEqual(["2026-03-20"]);
  });

  it("without the second field, it's just one day", () => {
    const l = deal("l1", "Event", { data_inicio: "2026-03-10", data_fim: "2026-03-12" });
    expect(diasDoNegocio(l, "data_inicio")).toEqual(["2026-03-10"]);
  });
});
