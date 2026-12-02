import { readFileSync } from "node:fs";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PainelDeMarcacao } from "@/components/agenda/PainelDeMarcacao";
import type { HorarioLivre, Pessoa } from "@/components/agenda/tipos";

afterEach(cleanup);

const NOW = new Date("2026-09-15T12:00:00");
const RESPONSIBLE: Pessoa = { id: "p1", nome: "Ana", trilha: 1 };


const TIMES: Record<string, HorarioLivre[]> = {
  "2026-09-16": [
    { instante: "2026-09-16T13:00:00.000Z", rotulo: "10:00" },
    { instante: "2026-09-16T14:00:00.000Z", rotulo: "11:00" },
  ],
};

type Props = Partial<ComponentProps<typeof PainelDeMarcacao>>;

function build(about: Props = {}) {
  const onConfirm = vi.fn(async () => undefined);
  const onDurationChange = vi.fn();
  render(
    <PainelDeMarcacao
      ancora={NOW}
      agora={NOW}
      responsavel={RESPONSIBLE}
      fuso="America/Sao_Paulo"
      horariosPorDia={TIMES}
      duracaoMin={30}
      {...about}
      onConfirmar={onConfirm}
      onDuracaoMudar={onDurationChange}
    />,
  );
  return { onConfirmar: onConfirm, onDuracaoMudar: onDurationChange };
}

function fieldOfDuration(): HTMLInputElement {
  return screen.getByTestId("duracao-do-atendimento") as HTMLInputElement;
}

describe("service duration is the DEFAULT of appointment, not the only option", () => {
  it("the field opens with the service duration already filled in", () => {
    build({ duracaoMin: 30 });
    expect(fieldOfDuration().value).toBe("30");

    expect(screen.getByText("Duration (minutes)")).toBeInTheDocument();
  });

  it("the default is SERVICE: a 45 minute type opens with 45", () => {
    build({ duracaoMin: 45 });
    expect(fieldOfDuration().value).toBe("45");
  });

  it("the own schedule service (no choice) shows the duration, not a field", () => {
    build({ duracaoMin: 60, permiteEscolherDuracao: false });
    expect(screen.queryByTestId("duracao-do-atendimento")).not.toBeInTheDocument();
    expect(screen.getByText("60 minutos")).toBeInTheDocument();
  });
});

describe("changing the duration notifies those who calculate the times", () => {
  it("announces the new value — the list belongs to the server, and it needs to know", () => {
    const { onDuracaoMudar: onDurationChange } = build({ duracaoMin: 30 });
    fireEvent.change(fieldOfDuration(), { target: { value: "90" } });
    expect(onDurationChange).toHaveBeenLastCalledWith(90);
  });

  it("change the duration CLEARS the time already chosen, and the list sends again", () => {
    build({ duracaoMin: 30 });
    fireEvent.click(screen.getByTestId("dia-2026-09-16"));
    fireEvent.click(screen.getByTestId("horario-10:00"));
    expect(screen.getByTestId("confirmacao")).toBeInTheDocument();

    fireEvent.change(fieldOfDuration(), { target: { value: "90" } });
    expect(screen.queryByTestId("confirmacao")).not.toBeInTheDocument();
    expect(screen.getByTestId("painel-de-marcacao")).toHaveAttribute("data-tempo", "escolhendo-horario");
  });

  it("confirmation takes the chosen duration along with it", async () => {
    const { onConfirmar: onConfirm } = build({ duracaoMin: 30 });
    fireEvent.change(fieldOfDuration(), { target: { value: "90" } });
    fireEvent.click(screen.getByTestId("dia-2026-09-16"));
    fireEvent.click(screen.getByTestId("horario-10:00"));
    fireEvent.click(screen.getByTestId("confirmar-marcacao"));



    await waitFor(() =>
      expect(onConfirm).toHaveBeenCalledWith("2026-09-16T13:00:00.000Z", 90),
    );
  });
});

describe("value outside 5…1440 is barred HERE, not at the bank", () => {
  it("3 minutes: shows the reason, does not announce and stops Confirm", () => {
    const { onDuracaoMudar: onDurationChange } = build({ duracaoMin: 30 });
    onDurationChange.mockClear();
    fireEvent.change(fieldOfDuration(), { target: { value: "3" } });

    expect(screen.getByTestId("duracao-invalida")).toHaveTextContent(
      "Choose a duration between 5 and 1440 minutes.",
    );


    expect(onDurationChange).not.toHaveBeenCalled();
  });

  it("above the ceiling is also refused", () => {
    build({ duracaoMin: 30 });
    fireEvent.change(fieldOfDuration(), { target: { value: "1441" } });
    expect(screen.getByTestId("duracao-invalida")).toBeInTheDocument();
  });

  it("with an invalid duration, Confirm is stuck — and no request is sent", () => {
    const { onConfirmar: onConfirm } = build({ duracaoMin: 30 });
    fireEvent.click(screen.getByTestId("dia-2026-09-16"));
    fireEvent.click(screen.getByTestId("horario-10:00"));
    fireEvent.change(fieldOfDuration(), { target: { value: "2" } });



    expect(screen.queryByTestId("confirmar-marcacao")).not.toBeInTheDocument();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("empty is also invalid: 0 is not a duration", () => {
    build({ duracaoMin: 30 });
    fireEvent.change(fieldOfDuration(), { target: { value: "" } });
    expect(screen.getByTestId("duracao-invalida")).toBeInTheDocument();
  });

  it("Returning to a valid value removes the warning and announces again", () => {
    const { onDuracaoMudar: onDurationChange } = build({ duracaoMin: 30 });
    fireEvent.change(fieldOfDuration(), { target: { value: "3" } });
    fireEvent.change(fieldOfDuration(), { target: { value: "45" } });
    expect(screen.queryByTestId("duracao-invalida")).not.toBeInTheDocument();
    expect(onDurationChange).toHaveBeenLastCalledWith(45);
  });
});

describe("in a service the screen does not offer or send duration", () => {
  const screenLocal = readFileSync("app/app/agenda/_client.tsx", "utf8");
  const page = readFileSync("app/app/agenda/page.tsx", "utf8");

  it("the page marks ALL services, not just the collective one", () => {
    expect(page).toContain("servico: t.service_enabled,");
  });

  it("the field disappears in any service — including individual services by professionals", () => {
    expect(screenLocal).toMatch(/permiteEscolherDuracao=\{!(?:tipo|eventType)\.servico\}/);
    expect(screenLocal).not.toMatch(/permiteEscolherDuracao=\{!(?:remarcandoId|reschedulingId)/);
  });

  it("the POST of a service does not take duration_minutes", () => {
    const start = screenLocal.search(/return (?:marcar|book)\b/);
    expect(start).toBeGreaterThan(-1);
    const block = screenLocal.slice(start, screenLocal.indexOf(".then((r) => {", start));
    expect(block).toMatch(/duration_minutes: (?:tipo|eventType)\.servico \? undefined : (?:duracaoDoAtendimento|appointmentDuration)/);
  });

  it("querying a service's timetable does not send duration_minutes", () => {
    expect(screenLocal).toMatch(/duracao_minutos: (?:tipo|eventType)\.servico\s*\?\s*undefined/);
  });

  it("⭐ the redial PATCH TAKES the chosen duration (#4450)", () => {
    const start = screenLocal.search(/return (?:remarcar|reschedule)\b/);
    expect(start).toBeGreaterThan(-1);
    const block = screenLocal.slice(start, screenLocal.indexOf(".then((r) => {", start));
    expect(block).toMatch(/duration_minutes: (?:tipo|eventType)\.servico \? undefined : (?:duracaoDoAtendimento|appointmentDuration)/);
  });

  it("⭐ when rescheduling, the time query uses the TYPED duration, not the block duration (#4450)", () => {
    expect(screenLocal).toMatch(
      /duracao_minutos: (?:tipo|eventType)\.servico\s*\?\s*undefined\s*:\s*\((?:duracaoEscolhida|selectedDuration) \?\? (?:duracaoDoCompromisso|reschedulingDuration) \?\? (?:tipo|eventType)\.duracaoMin\)/,
    );
  });
});
