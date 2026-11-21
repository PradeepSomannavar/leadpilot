import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { FollowupEnrollmentDossie } from "@/hooks/followup/useFollowupEnrollment";
import type * as DateFnsLocale from "date-fns/locale";

import { DossieDoFollowup } from "./DossieDoFollowup";

const dados = vi.hoisted(() => {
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
    data: dados.data,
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

describe("o dossiê não lê falha do motor como contato com o cliente (#2014)", () => {
  it("Falha do motor: o rótulo fala da etapa e da nova tentativa automática, não de contato nem de envio", () => {
    dados.data.outcome = null;
    // Um `last_error` que o motor de fato grava (lib/followup/node-handlers.ts).
    dados.data.last_error = 'wait node "n1" has no outbound edge after elapsing';
    dados.data.attempts = 2;
    dados.data.max_attempts = 5;
    render(<DossieDoFollowup id={dados.data.id} canWrite={true} />);
    const aviso = screen.getByText(/Failed to process the step/);
    expect(aviso.textContent).toContain('wait node "n1" has no outbound edge after elapsing');
    expect(aviso.textContent).toContain("automatic retry");
    expect(aviso.textContent).toContain("2");
    expect(aviso.textContent).toContain("5");
    expect(aviso.textContent).not.toMatch(/Última falha|envio/i);
  });

  it("Etapas executadas: o contador de passos não usa mais o jargão de tentativa", () => {
    dados.data.last_error = null;
    dados.data.outcome = null;
    render(<DossieDoFollowup id={dados.data.id} canWrite={true} />);
    expect(screen.queryByText("Steps taken")).toBeNull();
    expect(screen.getByText("Steps run")).toBeTruthy();
  });

  it("o desfecho sai legível em vez do valor cru do wire", () => {
    dados.data.last_error = null;
    dados.data.outcome = "exhausted";
    render(<DossieDoFollowup id={dados.data.id} canWrite={true} />);
    const desfecho = screen.getByText(/Outcome/);
    expect(desfecho.textContent).toContain("Ended without conversion");
    expect(desfecho.textContent).not.toContain("exhausted");
  });
});