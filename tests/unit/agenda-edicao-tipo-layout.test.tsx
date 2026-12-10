import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AppointmentTypesClient,
  type AppointmentTypeRow,
} from "@/app/app/settings/tenant/agenda/_client";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
vi.mock("@/components/calendar/ConnectedCalendars", () => ({ ConnectedCalendars: () => null }));
vi.mock("@/components/calendar/PresenceDeadlines", () => ({ AttendanceConfirmationTiming: () => null }));
vi.mock("@/components/calendar/CustomerFromAppointment", () => ({ CustomerFromAppointment: () => null }));
vi.mock("@/components/calendar/BlockedDays", () => ({ BlockedDays: () => null }));

const ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

const TYPE: AppointmentTypeRow = {
  id: ID,
  name: "Support",
  slug: "atendimento",
  description: null,
  category: "consulta",
  duration_minutes: 60,
  location_kind: "in_person",
  location_details: null,
  default_owner_user_id: "user-1",
  requires_confirmation: false,
  is_active: true,
  default_price_cents: null,
  reminder_enabled: true,
  reminder_minutes_before: 1440,
  reminder_extra_offsets_minutes: [180],
  reminder_body: "Amanhã tem",
  reminder_bodies: { "180": "Falta pouco" },
};

afterEach(() => {
  cleanup();
});

describe("type editing — dynamic reminders", () => {
  it("warning cards do not share grid with type name", async () => {
    render(
      <AppointmentTypesClient
        tiposIniciais={[TYPE]}
        pessoas={[{ id: "user-1", papel: "admin", nome: "Secretária" }]}
        podeEditar
        usuarioAtualId="user-1"
        podeConfigurarGoogle={false}
        clientePelaAgendaLigado={false}
        colegasPodemMexerNaAgendaLigado={true}
        podeMudarAgendaDosColegas={false}
        podeLigarClientePelaAgenda={false}
        meetAbertoLigado={false}
        podeMudarMeetAberto={false}
      />,
    );

    await userEvent.click(screen.getByTestId(`editar-${ID}`));

    const name = screen.getByTestId(`editar-nome-${ID}`);
    const minutes = screen.getByTestId(`editar-lembrete-minutos-${ID}`);
    const list = minutes.closest("ul");

    expect(list, "a lista de lembretes sumiu").toBeTruthy();
    expect(list).toContainElement(minutes);
    expect(list).not.toContainElement(name);
  });

  it("each warning already recorded comes with its own text, and you can add another", async () => {
    render(
      <AppointmentTypesClient
        tiposIniciais={[TYPE]}
        pessoas={[{ id: "user-1", papel: "admin", nome: "Secretária" }]}
        podeEditar
        usuarioAtualId="user-1"
        podeConfigurarGoogle={false}
        clientePelaAgendaLigado={false}
        colegasPodemMexerNaAgendaLigado={true}
        podeMudarAgendaDosColegas={false}
        podeLigarClientePelaAgenda={false}
        meetAbertoLigado={false}
        podeMudarMeetAberto={false}
      />,
    );

    await userEvent.click(screen.getByTestId(`editar-${ID}`));

    expect(screen.getByTestId(`editar-lembrete-texto-${ID}`)).toHaveValue("Amanhã tem");
    expect(screen.getByTestId(`editar-lembrete-texto-${ID}-1`)).toHaveValue("Falta pouco");

    await userEvent.click(screen.getByTestId(`editar-lembrete-adicionar-${ID}`));
    expect(screen.getByTestId(`editar-lembrete-texto-${ID}-2`)).toBeInTheDocument();
    expect(screen.getByTestId(`editar-lembrete-texto-${ID}-2`)).toHaveValue("");
  });
});
