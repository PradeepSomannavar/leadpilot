import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { FollowupEnrollmentDossie } from "@/hooks/followup/useFollowupEnrollment";
import type * as DateFnsLocale from "date-fns/locale";

import { DossieDoFollowup } from "./DossieDoFollowup";

const data = vi.hoisted(() => {
  const data: FollowupEnrollmentDossie = {
    id: "9f2c1b6a-4d7e-4f8a-9c0b-1d2e3f4a5b6c",
    status: "active",
    current_node_id: "n1",
    next_eval_at: null,
    claimed_until: null,
    motor_ocupado: false,
    started_at: "2026-09-01T10:00:00Z",
    completed_at: null,
    updated_at: "2026-09-01T10:00:00Z",
    outcome: null,
    cancel_reason: null,
    last_error: null,
    attempts: 0,
    max_attempts: 5,
    steps_taken: 2,
    contact: { id: "c1", name: "Maria" },
    flow: { pointer_id: "p1", name: "Sales", version_id: "v1" },
    agent_name: null,
    no_atual: null,
    nos: [],
    saidas: [],
    eventos: [],
    eventos_truncados: false,
    plano_de_tempo: null,
    autores: {},
  };
  return { data };
});

vi.mock("@/hooks/followup/useFollowupEnrollment", () => ({
  useFollowupEnrollment: () => ({
    data: data.data,
    isLoading: false,
    isError: false,
  }),
  useIntervirNoFollowup: () => ({ mutate: () => {}, isPending: false }),
}));
vi.mock("@/hooks/followup/useFollowupQueue", () => ({
  useCancelFollowupEnrollment: () => ({ mutate: () => {}, isPending: false }),
}));
vi.mock("sonner", () => ({ toast: { success: () => {}, error: () => {} } }));
vi.mock("@/hooks/i18n/useLocaleDeData", async () => {
  const { ptBR } = await vi.importActual<typeof DateFnsLocale>("date-fns/locale");
  return {
    useLocaleDeData: () => ptBR,
    useTagDeIdioma: () => "pt-BR",
  };
});

describe("the dossier does not misread an engine failure as customer contact (#2014)", () => {
  it("Engine failure: label describes the step and automatic retry, not contact or sending", () => {
    data.data.outcome = null;
  // A `last_error` value the engine actually writes (lib/followup/node-handlers.ts).
    data.data.last_error = 'wait node "n1" has no outbound edge after elapsing';
    data.data.attempts = 2;
    data.data.max_attempts = 5;
    render(<DossieDoFollowup id={data.data.id} canWrite={true} />);
    const warning = screen.getByText(/Failed to process the step/);
    expect(warning.textContent).toContain('wait node "n1" has no outbound edge after elapsing');
    expect(warning.textContent).toContain("automatic retry");
    expect(warning.textContent).toContain("2");
    expect(warning.textContent).toContain("5");
    expect(warning.textContent).not.toMatch(/Última falha|envio/i);
  });

  it("Executed steps: the step counter no longer uses retry jargon", () => {
    data.data.last_error = null;
    data.data.outcome = null;
    render(<DossieDoFollowup id={data.data.id} canWrite={true} />);
    expect(screen.queryByText("Steps taken")).toBeNull();
    expect(screen.getByText("Steps run")).toBeTruthy();
  });

  it("renders a readable outcome instead of the raw wire value", () => {
    data.data.last_error = null;
    data.data.outcome = "exhausted";
    render(<DossieDoFollowup id={data.data.id} canWrite={true} />);
    const outcome = screen.getByText(/Outcome/);
    expect(outcome.textContent).toContain("Ended without conversion");
    expect(outcome.textContent).not.toContain("exhausted");
  });
});
