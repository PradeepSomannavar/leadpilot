import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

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
  useFollowupEnrollment: () => ({ data: data.data, isLoading: false, isError: false }),
  useIntervirNoFollowup: () => ({ mutate: () => {}, isPending: false }),
}));
vi.mock("@/hooks/followup/useFollowupQueue", () => ({
  useCancelFollowupEnrollment: () => ({ mutate: () => {}, isPending: false }),
}));
vi.mock("sonner", () => ({ toast: { success: () => {}, error: () => {} } }));
vi.mock("@/hooks/i18n/useLocaleDeData", async () => {
  const { ptBR } = await vi.importActual<typeof DateFnsLocale>("date-fns/locale");
  return { useLocaleDeData: () => ptBR, useTagDeIdioma: () => "pt-BR" };
});

afterEach(cleanup);

function openWithStatus(status: string, canWrite = true) {
  data.data.status = status;
  render(<DossieDoFollowup id={data.data.id} canWrite={canWrite} />);
}

describe("follow-up dossier cancel button", () => {
  it.each(["dormente", "coletando"])("status %s: has the button, like the queue and the route", (status) => {
    openWithStatus(status);
    expect(screen.queryByTestId("dossie-cancelar")).not.toBeNull();
  });

  it.each(["active", "waiting_reply", "paused_handoff", "paused_manual"])(
    "control: status %s still has the button",
    (status) => {
      openWithStatus(status);
      expect(screen.queryByTestId("dossie-cancelar")).not.toBeNull();
    },
  );

  it("control: completed status has no button", () => {
    openWithStatus("completed");
    expect(screen.queryByTestId("dossie-cancelar")).toBeNull();
  });

  it("control: without write permission, even a dormant item has no button", () => {
    openWithStatus("dormente", false);
    expect(screen.queryByTestId("dossie-cancelar")).toBeNull();
  });
});
