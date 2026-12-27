import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import {
  HOUR_HEIGHT_PX,
  CalendarGrid,
  GRID_WINDOW,
} from "@/components/calendar/CalendarGrade";
import type { Appointment, Person } from "@/components/calendar/types";
import { partsInTimeZone } from "@/lib/calendar/time-zone";

afterEach(cleanup);


const NOW = new Date("2026-09-16T14:30:00Z");

const CANDIDATES = [
  "America/Sao_Paulo",
  "Asia/Tokyo",
  "Pacific/Auckland",
  "Europe/Lisbon",
  "Australia/Sydney",
  "UTC",
];
const IN_GRID = (f: string) => {
  const h = partsInTimeZone(NOW, f).hora;
  return h >= GRID_WINDOW.primeira && h <= GRID_WINDOW.ultima;
};
const TIMEZONE =
  CANDIDATES.find(
    (f) => IN_GRID(f) && partsInTimeZone(NOW, f).hora !== NOW.getHours(),
  ) ?? "UTC";

const PEOPLE: Person[] = [{ id: "p1", nome: "Ana", trilha: 1 }];

const COMMITMENT: Appointment = {
  id: "a1",
  titulo: "Consultation",
  responsavelId: "p1",

  comeca: "2026-09-16T14:30:00Z",
  termina: "2026-09-16T15:15:00Z",
  origem: "ui",
  situacao: "confirmed",
};


function topExpected(instant: Date, timezone: string): string {
  const p = partsInTimeZone(instant, timezone);
  const minutes = (p.hora - GRID_WINDOW.primeira) * 60 + p.minuto;
  return `${(minutes / 60) * HOUR_HEIGHT_PX}px`;
}

function clockEnvironment(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

function desenhar(timezone: string) {
  return render(
    <CalendarGrid
      visao="dia"


      ancora={new Date(2026, 8, 16, 12)}
      agora={NOW}
      fuso={timezone}
      pessoas={PEOPLE}
      agendamentos={[COMMITMENT]}
    />,
  );
}

function labelCard(): string {
  return screen.getByTestId("agendamento-a1").textContent ?? "";
}

describe("grid on the organization spindle", () => {
  it("choose a time zone that actually differs from the environment — without this nothing is proven", () => {
    expect(TIMEZONE).not.toBe(clockEnvironment());
    expect(partsInTimeZone(NOW, TIMEZONE).hora).not.toBe(NOW.getHours());
  });

  it("the now ruler points to the ORGANIZATION time, not the browser time", () => {
    desenhar(TIMEZONE);
    const rule = screen.getByTestId("regua-do-agora");
    expect(rule.getAttribute("style")).toContain(topExpected(NOW, TIMEZONE));



    expect(topExpected(NOW, TIMEZONE)).not.toBe(topExpected(NOW, clockEnvironment()));
  });

  it("the card shows the organization's wall time", () => {
    desenhar(TIMEZONE);
    const p = partsInTimeZone(new Date(COMMITMENT.comeca), TIMEZONE);
    const two = (n: number) => String(n).padStart(2, "0");
    const expected = `${two(p.hora)}:${two(p.minuto)}`;

    expect(labelCard()).toContain(expected);
    expect(expected).not.toBe(
      `${String(new Date(COMMITMENT.comeca).getHours()).padStart(2, "0")}:${String(
        new Date(COMMITMENT.comeca).getMinutes(),
      ).padStart(2, "0")}`,
    );
  });

  it("zone the same as the environment: nothing changes — it’s the identity", () => {
    const environment = clockEnvironment();
    desenhar(environment);

    if (IN_GRID(environment)) {
      const rule = screen.getByTestId("regua-do-agora");
      expect(rule.getAttribute("style")).toContain(topExpected(NOW, environment));


      expect(rule.getAttribute("style")).not.toContain(topExpected(NOW, TIMEZONE));
      return;
    }

    expect(screen.queryByTestId("regua-do-agora")).toBeNull();
    expect(IN_GRID(environment)).toBe(false);
  });
});
