import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { InteractiveCalendar } from "@/components/calendar/CalendarInterativa";
import type { Appointment, Person } from "@/components/calendar/types";
import { partsInTimeZone } from "@/lib/calendar/time-zone";
import { ptBR } from "date-fns/locale";

const SLOT = "2026-09-16T13:00:00.000Z";

vi.mock("@/hooks/calendar/useAvailableSlots", () => ({
  useAvailableSlots: () => ({
    data: {
      slots: [{ inicio: SLOT, fim: "2026-09-16T13:30:00.000Z" }],
      fuso_da_regra: "America/Sao_Paulo",
      publicou_horarios: true,
    },
    isError: false,
    isLoading: false,
  }),
}));

vi.mock("@/hooks/calendar/useAvailableSlotsByPerson", () => ({
  useAvailableSlotsByPerson: () => ({}),
}));

vi.mock("@/hooks/i18n/useT", () => ({
  useT: () => (key: string) => key,
}));

vi.mock("@/hooks/i18n/useLocaleDeData", () => ({


  useDateLocale: () => ptBR,
}));

vi.mock("@/hooks/calendar/useRescheduleAppointment", () => ({
  useRescheduleAppointment: () => ({ remarcar: vi.fn() }),
}));

afterEach(cleanup);


const TIMEZONE_OF_ORG = "America/Sao_Paulo";
const PAREDE_EXPECTED = "10:00";

function build(timezone: string) {
  const people: Person[] = [];
  const appointments: Appointment[] = [];
  return render(
    <InteractiveCalendar
      visao="dia"
      ancora={new Date(2026, 8, 16, 12)}
      agora={new Date("2026-09-16T10:00:00Z")}
      fuso={timezone}
      pessoas={people}
      agendamentos={appointments}
      recorte={{ de: "2026-09-16T13:00:00.000Z", ate: "2026-09-16T14:00:00.000Z" }}
      tipo={{ id: "t1", duracaoMin: 30 }}
      tipos={[{ id: "t1", nome: "Consultation", duracaoMin: 30 }]}
      onEscolherTipo={vi.fn()}
      onMarcarEm={vi.fn()}
    />,
  );
}


function paredeEnvironment(): string {
  const hour = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(SLOT));
  return hour;
}

describe("the free time map is created in the organization's time zone", () => {
  it("announces ORG wall time, not browser time", () => {
    build(TIMEZONE_OF_ORG);

    const free = screen.getAllByTestId(/^bloco-/).filter((n) => within(n).queryAllByRole("button").length > 0);
    const first = document.querySelector("[data-livre='true']");
    expect(first).not.toBeNull();
    const aria = first?.getAttribute("aria-label") ?? "";
    expect(aria).toContain(`Book at ${PAREDE_EXPECTED}`);


    expect(document.querySelector(`[data-testid^="bloco-${"2026-09-16"}-"]`)).not.toBeNull();
    void free;
  });

  it("fails if the map reads the room clock again", () => {
    const environment = paredeEnvironment();
    expect(partsInTimeZone(new Date(SLOT), TIMEZONE_OF_ORG).hora).toBe(10);

    if (environment === PAREDE_EXPECTED) {


      expect(environment).toBe(PAREDE_EXPECTED);
      return;
    }

    build(TIMEZONE_OF_ORG);
    const first = document.querySelector("[data-livre='true']");
    expect(first).not.toBeNull();
    const aria = first?.getAttribute("aria-label") ?? "";


    expect(aria).not.toContain(`Book at ${environment}`);
    expect(aria).toContain(`Book at ${PAREDE_EXPECTED}`);
  });
});
