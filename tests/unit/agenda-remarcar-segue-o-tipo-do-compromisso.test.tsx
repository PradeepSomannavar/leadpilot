import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { CalendarClient } from "@/app/app/agenda/_client";



beforeAll(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }),
  });
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/app/agenda",
}));

vi.mock("@/hooks/auth/AuthProvider", () => ({
  usePermission: () => true,
  useAuth: () => ({ user: { id: "u1" }, activeOrg: { id: "o1", role: "agent" } }),
  useActiveOrg: () => ({
    id: "o1",
    orgId: "o1",
    country: "BR",
    timezone: "America/Sao_Paulo",
    role: "agent",
  }),
}));

const translate = Object.assign((text: string) => text, { t: (text: string) => text });
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => translate }));

vi.mock("@/hooks/i18n/useLocaleDeData", async () => {
  const { ptBR } = await import("date-fns/locale");
  return { useDateLocale: () => ptBR, useLanguageTag: () => "pt-BR" };
});

const corposOfPost = vi.hoisted(() => [] as Array<Record<string, unknown>>);
const corposOfPatch = vi.hoisted(() => [] as Array<Record<string, unknown>>);

vi.mock("@/hooks/calendar/useMarcarAgendamento", () => ({
  useBookAppointment: () => ({
    mutateAsync: async (newValue: Record<string, unknown>) => {
      corposOfPost.push(newValue);
      return { data: { id: "novo-1" } };
    },
    isPending: false,
  }),
}));

vi.mock("@/hooks/calendar/useRemarcarAgendamento", () => ({
  useRescheduleAppointment: () => ({
    mutateAsync: async (entry: Record<string, unknown>) => {
      corposOfPatch.push(entry);
      return { data: { id: String(entry.id) } };
    },
    isPending: false,
  }),
  useCancelAppointment: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRecordOutcome: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));


const filtersOfQuery = vi.hoisted(() => [] as Array<Record<string, unknown> | null>);
vi.mock("@/hooks/calendar/useHorariosLivres", () => ({
  useAvailableSlots: (filter: Record<string, unknown> | null) => (filtersOfQuery.push(filter), {
    data: {
      slots: [{ inicio: "2026-09-16T13:00:00.000Z" }, { inicio: "2026-09-16T14:00:00.000Z" }],
      fuso_da_regra: "America/Sao_Paulo",
      publicou_horarios: true,
    },
    isError: false,
    isLoading: false,
  }),
}));

vi.mock("@/hooks/calendar/useAgendamentos", () => ({
  useAppointments: () => ({ data: undefined, isError: false, isLoading: false }),
}));

vi.mock("@/hooks/calendar/usePessoasDaAgenda", () => ({
  useCalendarPeople: () => ({ data: [], isError: false, isLoading: false }),
}));

vi.mock("@/lib/calendar/vinculo-da-marcacao", () => ({
  useBookingLink: () => ({
    vinculo: { contact: null, conversation: null },
    registrarRota: vi.fn(() => false),
    reiniciar: vi.fn(),
    escolher: vi.fn(),
    escolherVinculo: vi.fn(),
  }),
}));

const SERVICE = {
  id: "tipo-atendimento",
  nome: "Support",
  duracaoMin: 30,
  donoId: null,
  localKind: null,
  localDetalhes: null,
};
const AULA = { ...SERVICE, id: "tipo-aula", nome: "Aula Coletiva", duracaoMin: 40, servico: true };

function build(appointments: Array<Record<string, unknown>>) {
  const customer = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={customer}>
      <CalendarClient
        fusoDaAgenda="America/Sao_Paulo"
        fusoDeApresentacao="America/Sao_Paulo"
        hojeNaOrganizacao="2026-09-16"
        usuarioId="u-atendente"
        googleConfigurado={false}
        faltaNoGoogle={[]}

        tiposIniciais={[SERVICE, AULA]}
        agendamentosIniciais={appointments as never}
        podeMarcar
      />
    </QueryClientProvider>,
  );
}

const commitment = (typeId: string, ends: string) => ({
  id: "a1",
  revision: 3,
  titulo: "Appointment",
  responsavelId: "",
  tipoId: typeId,
  comeca: "2026-09-16T13:00:00.000Z",
  termina: ends,
  origem: "ui",
  situacao: "confirmed",
});

function rescheduleTo10H() {
  fireEvent.click(screen.getByTestId("remarcar-a1"));
  fireEvent.click(screen.getByTestId("dia-2026-09-16"));
  fireEvent.click(screen.getByTestId("horario-10:00"));
  fireEvent.click(screen.getByTestId("confirmar-marcacao"));
}

beforeEach(() => {
  corposOfPatch.length = 0;
  filtersOfQuery.length = 0;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-09-16T12:00:00.000Z"));
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe("reschedule a SERVICE with another type selected in the grid", () => {
  it("⭐ the panel is from the service, without duration field, and PATCH does not take duration_minutes", async () => {
    build([commitment(AULA.id, "2026-09-16T13:40:00.000Z")]);

    fireEvent.click(screen.getByTestId("remarcar-a1"));
    expect(screen.getByText(/Schedule\s+Aula Coletiva/)).not.toBeNull();
    expect(screen.queryByTestId("duracao-do-atendimento")).toBeNull();


    const ofPanel = filtersOfQuery.filter((f) => f?.event_type_id === AULA.id);
    expect(ofPanel.length).toBeGreaterThan(0);
    expect(ofPanel.every((f) => f?.duracao_minutos === undefined)).toBe(true);

    fireEvent.click(screen.getByTestId("dia-2026-09-16"));
    fireEvent.click(screen.getByTestId("horario-10:00"));
    fireEvent.click(screen.getByTestId("confirmar-marcacao"));

    await waitFor(() => expect(corposOfPatch).toHaveLength(1));
    expect(corposOfPatch[0]).toMatchObject({ id: "a1", starts_at: "2026-09-16T13:00:00.000Z" });
    expect(corposOfPatch[0]).not.toHaveProperty("duration_minutes", expect.anything());
  });
});

describe("control: rescheduling a common appointment continues to take the duration (#4450)", () => {
  it("PATCH takes the block length as duration", async () => {
    build([commitment(SERVICE.id, "2026-09-16T13:50:00.000Z")]);

    rescheduleTo10H();

    await waitFor(() => expect(corposOfPatch).toHaveLength(1));
    expect(corposOfPatch[0]).toMatchObject({ id: "a1", duration_minutes: 50 });
  });
});
