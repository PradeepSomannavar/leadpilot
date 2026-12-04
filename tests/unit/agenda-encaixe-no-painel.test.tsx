import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PainelDeMarcacao } from "@/components/agenda/PainelDeMarcacao";
import type { HorarioLivre, Pessoa } from "@/components/agenda/tipos";
import { ApiError } from "@/lib/api/types";
import { dayWithoutWindowMessage } from "@/lib/agenda/o-que-falta-no-dia";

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
  const onConfirm = about.onConfirmar ?? vi.fn(async () => undefined);
  render(
    <PainelDeMarcacao
      ancora={NOW}
      agora={NOW}
      responsavel={RESPONSIBLE}
      fuso="America/Sao_Paulo"
      horariosPorDia={TIMES}
      {...about}
      onConfirmar={onConfirm}
    />,
  );
  return { onConfirmar: onConfirm };
}

function panel() {
  return screen.getByTestId("painel-de-marcacao");
}


function chooseFit(day: string, hour: string) {
  fireEvent.click(screen.getByTestId(`dia-${day}`));
  const open = screen.queryByTestId("abrir-encaixe");
  if (open) fireEvent.click(open);
  fireEvent.change(screen.getByTestId("hora-do-encaixe"), { target: { value: hour } });
  fireEvent.click(screen.getByTestId("usar-hora-do-encaixe"));
}

describe("the option exists only where the prop connects", () => {
  it("without `permiteEncaixe` the panel is as usual: no doors, day without grid off", () => {
    build();
    fireEvent.click(screen.getByTestId("dia-2026-09-16"));

    expect(screen.queryByTestId("abrir-encaixe")).toBeNull();
    expect(screen.queryByTestId("hora-do-encaixe")).toBeNull();
    expect(screen.getByTestId("dia-2026-09-20")).toBeDisabled();
  });

  it("with the prop, the gridded day offers 'Other time' collapsed, below the times", () => {
    build({ permiteEncaixe: true });
    fireEvent.click(screen.getByTestId("dia-2026-09-16"));

    expect(screen.getByTestId("horario-10:00")).toBeInTheDocument();
    expect(screen.getByTestId("abrir-encaixe")).toHaveTextContent("Another time");
    expect(screen.queryByTestId("hora-do-encaixe")).toBeNull();
    const before = screen.getByTestId("encaixe").compareDocumentPosition(screen.getByTestId("lista-de-horarios"));
    expect(before & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  });

  it("with the prop, the day WITHOUT published time is clickable and opens directly in the time field", () => {


    build({ permiteEncaixe: true });
    const sunday = screen.getByTestId("dia-2026-09-20");

    expect(sunday).toBeEnabled();
    expect(sunday).toHaveAttribute("data-disponivel", "false");
    fireEvent.click(sunday);
    expect(screen.getByTestId("hora-do-encaixe")).toBeInTheDocument();
    expect(screen.getByTestId("encaixe")).toHaveTextContent(dayWithoutWindowMessage(true));
    expect(screen.queryByText("No published time slots on this day.")).toBeNull();


    const after = screen.getByTestId("encaixe").compareDocumentPosition(screen.getByTestId("lista-de-horarios"));
    expect(after & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("day that has passed is still erased, with or without the prop", () => {
    build({ permiteEncaixe: true });
    expect(screen.getByTestId("dia-2026-09-14")).toBeDisabled();
  });

  it("anyone who has never published a journey does not win the slot — the server would refuse", () => {
    build({ permiteEncaixe: true, publicouHorarios: false, horariosPorDia: {} });

    expect(screen.getByTestId("sem-jornada-publicada")).toBeInTheDocument();
    expect(screen.getByTestId("dia-2026-09-16")).toBeDisabled();
    expect(screen.getByTestId("dia-2026-09-20")).toBeDisabled();
  });

  it("without a known time zone there is no way to tell what time '10:30' is — the option does not appear", () => {
    build({ permiteEncaixe: true, fuso: undefined });
    fireEvent.click(screen.getByTestId("dia-2026-09-16"));

    expect(screen.queryByTestId("abrir-encaixe")).toBeNull();
    expect(screen.getByTestId("dia-2026-09-20")).toBeDisabled();
  });
});

describe("the time entered becomes the instant in the time zone that the panel displays", () => {
  it.each([
    ["America/Sao_Paulo", "2026-09-16", "10:30", "2026-09-16T13:30:00.000Z"],

    ["America/Sao_Paulo", "2026-09-16", "23:45", "2026-09-17T02:45:00.000Z"],
    ["America/Sao_Paulo", "2026-09-20", "00:15", "2026-09-20T03:15:00.000Z"],
    ["Asia/Tokyo", "2026-09-16", "00:30", "2026-09-15T15:30:00.000Z"],
  ])("%s, %s at %s → %s", async (timezone, day, hour, expected) => {
    const { onConfirmar: onConfirm } = build({ permiteEncaixe: true, fuso: timezone });

    chooseFit(day, hour);
    expect(panel()).toHaveAttribute("data-tempo", "confirmando");

    fireEvent.click(screen.getByTestId("confirmar-marcacao"));

    await waitFor(() => expect(panel()).toHaveAttribute("data-tempo", "marcado"));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith(expected, expect.any(Number));
  });

  it("without time entered, 'Use' is disabled", () => {
    build({ permiteEncaixe: true });
    fireEvent.click(screen.getByTestId("dia-2026-09-20"));
    expect(screen.getByTestId("usar-hora-do-encaixe")).toBeDisabled();
  });
});

describe("the server's refusal is on the panel", () => {
  const BUSY =
    "This time is already taken on the agent's calendar — by another appointment or by Google Calendar.";

  it("422 shows the route message, the panel does not say 'Marked.' and the time entered is", async () => {
    const onConfirm = vi.fn(async () => {
      throw new ApiError(422, "agenda_horario_indisponivel", undefined, "req-1", BUSY);
    });
    build({ permiteEncaixe: true, onConfirmar: onConfirm });

    chooseFit("2026-09-16", "10:30");
    fireEvent.click(screen.getByTestId("confirmar-marcacao"));

    expect(await screen.findByTestId("recusa-da-marcacao")).toHaveTextContent(BUSY);
    expect(panel()).toHaveAttribute("data-tempo", "confirmando");
    expect(screen.queryByText("Booked.")).toBeNull();
    expect(screen.getByTestId("hora-do-encaixe")).toHaveValue("10:30");


    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByTestId("hora-do-encaixe")).toHaveValue("10:30");
  });

  it("failure without route message (network, 5xx) says it didn't mark, without inventing a reason", async () => {
    const onConfirm = vi.fn(async () => {
      throw new ApiError(500, "internal_error", undefined, "req-2", "HTTP 500");
    });
    build({ permiteEncaixe: true, onConfirmar: onConfirm });

    chooseFit("2026-09-16", "10:30");
    fireEvent.click(screen.getByTestId("confirmar-marcacao"));

    const refusal = await screen.findByTestId("recusa-da-marcacao");
    expect(refusal).toHaveTextContent("The appointment wasn't booked. Try again.");
    expect(refusal).not.toHaveTextContent("HTTP 500");
  });

  it("Choosing another time removes the refusal of the previous one from the screen", async () => {
    const onConfirm = vi.fn(async () => {
      throw new ApiError(422, "agenda_horario_indisponivel", undefined, "req-3", BUSY);
    });
    build({ permiteEncaixe: true, onConfirmar: onConfirm });

    chooseFit("2026-09-16", "10:30");
    fireEvent.click(screen.getByTestId("confirmar-marcacao"));
    await screen.findByTestId("recusa-da-marcacao");

    fireEvent.click(screen.getByTestId("horario-11:00"));
    expect(screen.queryByTestId("recusa-da-marcacao")).toBeNull();
  });
});

describe("confirmation is taken to the view", () => {
  const original = Element.prototype.scrollIntoView;
  afterEach(() => {
    Element.prototype.scrollIntoView = original;
  });

  it("choosing the docking time scrolls the confirmation block, and the refusal scrolls again", async () => {
    const rolou = vi.fn();
    Element.prototype.scrollIntoView = rolou;
    const onConfirm = vi.fn(async () => {
      throw new ApiError(422, "agenda_horario_indisponivel", undefined, "req-4", "Ocupado.");
    });
    build({ permiteEncaixe: true, onConfirmar: onConfirm });

    chooseFit("2026-09-16", "10:30");
    expect(rolou).toHaveBeenCalledWith({ block: "nearest" });
    expect(rolou.mock.contexts.at(-1)).toBe(screen.getByTestId("confirmacao"));

    const before = rolou.mock.calls.length;
    fireEvent.click(screen.getByTestId("confirmar-marcacao"));
    await screen.findByTestId("recusa-da-marcacao");
    await waitFor(() => expect(rolou.mock.calls.length).toBeGreaterThan(before));
    expect(rolou.mock.contexts.at(-1)).toBe(screen.getByTestId("confirmacao"));
  });
});

describe("the calendar does not lock to the next month", () => {
  it("Next month is clickable even when the query only brought this month, and notifies those searching", async () => {
    const onMonthVisible = vi.fn();
    build({ onMesVisivel: onMonthVisible });

    expect(screen.getByTestId("mes-seguinte")).toBeEnabled();
    fireEvent.click(screen.getByTestId("mes-seguinte"));

    await waitFor(() => {
      expect(onMonthVisible.mock.calls.some((c) => (c[0] as Date).getMonth() === 9)).toBe(true);
    });
  });
});
