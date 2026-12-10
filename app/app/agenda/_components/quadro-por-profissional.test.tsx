import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { CalendarClient } from "@/app/app/agenda/_client";
import type { Appointment, Person } from "@/components/calendar/types";

const state = vi.hoisted(() => ({
  pessoas: [] as Array<{ id: string; nome: string; trilha: number }>,
  /** Argument passed to `useHorariosLivres` on each render; `null` means the panel is closed. */
  consultas: [] as Array<Record<string, unknown> | null>,
  marcar: null as null | ((body: Record<string, unknown>) => void),
  vivos: undefined as Appointment[] | undefined,
}));

beforeAll(() => {
  // The screen checks the width in an effect. Without `matchMedia`, rendering
  // fails with "window.matchMedia is not a function" before the test can run.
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

beforeEach(() => {
  state.consultas = [];
  state.pessoas = [];
});

afterEach(cleanup);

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

const translate = Object.assign((text: string) => text, { t: (text: string) => text });
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => translate }));

// `EntradaDaAgenda` asks the provider about route permissions. Without it, the
// whole render fails with "must be used inside <AuthProvider>".
vi.mock("@/hooks/auth/AuthProvider", () => ({
  usePermission: () => true,
  useAuth: () => ({ user: { id: "u-eu" }, activeOrg: { id: "o1", role: "agent" } }),
  // The panel opens with the customer field, and `NewContactDialog` reads the organization's country.
  useActiveOrg: () => ({ id: "o1", role: "agent", country: "BR" }),
}));

vi.mock("@/hooks/i18n/useLocaleDeData", async () => {
  const { ptBR } = await import("date-fns/locale");
  return { useDateLocale: () => ptBR, useLanguageTag: () => "pt-BR" };
});

vi.mock("@/hooks/calendar/useAgendamentos", () => ({
  // Use the live list: the board switches to a day-long range, and the initial
  // server render only applies to the range it was generated for.
  useAppointments: () => ({ data: state.vivos, isError: false, isLoading: false }),
}));

vi.mock("@/hooks/calendar/usePessoasDaAgenda", () => ({
  useCalendarPeople: () => ({ data: state.pessoas, isError: false, isLoading: false }),
}));

vi.mock("@/hooks/calendar/useHorariosLivres", () => ({
  useAvailableSlots: (filter: Record<string, unknown> | null) => {
    state.consultas.push(filter);
    return {
      data: { slots: [], fuso_da_regra: "America/Sao_Paulo", publicou_horarios: true },
      isError: false,
      isLoading: false,
    };
  },
}));

vi.mock("@/hooks/calendar/useHorariosLivresPorPessoa", () => ({
      // Each staff member has one open slot at 16:00. That is enough to verify
      // whose row was clicked; the actual scheduling engine has its own suite.
  useAvailableSlotsByPerson: (eventTypeId: string | null, ids: string[]) =>
    Object.fromEntries(
      ids.map((id) => [
        id,
        {
          slots: eventTypeId
            ? [{ inicio: "2026-09-16T16:00:00-03:00", fim: "2026-09-16T16:30:00-03:00" }]
            : null,
          falhou: false,
          publicou: true,
        },
      ]),
    ),
}));

vi.mock("@/hooks/calendar/useMarcarAgendamento", () => ({
  useBookAppointment: () => ({
    mutateAsync: async (body: Record<string, unknown>) => {
      state.marcar?.(body);
      return { data: { id: "novo" } };
    },
    isPending: false,
  }),
}));

vi.mock("@/hooks/calendar/useRemarcarAgendamento", () => ({
  useRescheduleAppointment: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCancelAppointment: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRecordOutcome: () => ({ mutateAsync: vi.fn(), isPending: false }),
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

/** Panel stub: displays the resolved calendar owner and provides a confirm button. */
vi.mock("@/components/calendar/BookingDashboard", () => ({
  BookingPanel: (props: {
    responsavel: Person;
    onConfirmar?: (timestamp: string, duration: number) => Promise<unknown>;
  }) => (
    <div data-testid="painel-stub">
      <span data-testid="painel-responsavel">{props.responsavel.nome}</span>
      <button
        type="button"
        data-testid="painel-confirmar"
        onClick={() => {
          void props.onConfirmar?.("2026-09-16T16:00:00-03:00", 30);
        }}
      >
        confirmar
      </button>
    </div>
  ),
}));

const ANA: Person = { id: "ana", nome: "Ana Prado", trilha: 1 };
const BRUNO: Person = { id: "bruno", nome: "Bruno Lima", trilha: 2 };

const EVENT_TYPES = [
  {
    id: "tipo-1",
    nome: "Consultation",
    duracaoMin: 30,
    // Bruno owns this event type: without a staff filter, the panel used to
    // show him and the POST booked on his calendar.
    donoId: BRUNO.id,
    localKind: null,
    localDetalhes: null,
  },
];

const APPOINTMENTS: Appointment[] = [
  {
    id: "a1",
    titulo: "Retorno — Ana",
    responsavelId: ANA.id,
    comeca: "2026-09-16T13:00:00-03:00",
    termina: "2026-09-16T13:30:00-03:00",
    origem: "ui",
    situacao: "confirmed",
  },
  {
    id: "b1",
    titulo: "Avaliação — Bruno",
    responsavelId: BRUNO.id,
    comeca: "2026-09-16T14:00:00-03:00",
    termina: "2026-09-16T14:30:00-03:00",
    origem: "ui",
    situacao: "confirmed",
  },
];

function renderCalendar({
  pessoas: people = [ANA, BRUNO],
  agendamentos: appointments = APPOINTMENTS,
  podeMarcar: canBook = true,
}: {
  pessoas?: Person[];
  agendamentos?: Appointment[];
  podeMarcar?: boolean;
} = {}) {
  state.pessoas = people.map((p) => ({ id: p.id, nome: p.nome, trilha: p.trilha }));
  state.vivos = appointments;
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(calendarTree(queryClient, appointments, canBook));
}

function calendarTree(queryClient: QueryClient, appointments: Appointment[], canBook: boolean) {
  return (
    <QueryClientProvider client={queryClient}>
      <CalendarClient
        fusoDaAgenda="America/Sao_Paulo"
        fusoDeApresentacao="America/Sao_Paulo"
        hojeNaOrganizacao="2026-09-16"
        usuarioId="u-eu"
        googleConfigurado={false}
        faltaNoGoogle={[]}
        tiposIniciais={EVENT_TYPES}
        agendamentosIniciais={appointments}
        podeMarcar={canBook}
      />
    </QueryClientProvider>
  );
}

async function openBoard() {
  await userEvent.click(screen.getByTestId("visao-quadro"));
  return screen.getByTestId("quadro-por-profissional");
}

describe("Staff board — a view of the same calendar", () => {
  it("offers 'Board' in the view switcher and renders a row for each staff member", async () => {
    renderCalendar();

    expect(screen.getByTestId("visao-quadro").textContent).toBe("Board");
    const board = await openBoard();

    expect(screen.getByTestId("visao-quadro").getAttribute("aria-pressed")).toBe("true");
    expect(board.getAttribute("data-dia")).toBe("2026-09-16");
    expect(screen.getByTestId("linha-profissional-ana")).toBeTruthy();
    expect(screen.getByTestId("linha-profissional-bruno")).toBeTruthy();
    // Hide the day/week grid: these are separate views, not two screens shown together.
    expect(screen.queryByTestId("grade-da-agenda")).toBeNull();
  });

  it("places each appointment on the row of the person handling it", async () => {
    renderCalendar();
    await openBoard();

    const anaRow = screen.getByTestId("linha-profissional-ana");
    const brunoRow = screen.getByTestId("linha-profissional-bruno");
    expect(anaRow.querySelector('[data-testid="quadro-agendamento-a1"]')).toBeTruthy();
    expect(anaRow.querySelector('[data-testid="quadro-agendamento-b1"]')).toBeNull();
    expect(brunoRow.querySelector('[data-testid="quadro-agendamento-b1"]')).toBeTruthy();
  });

  it("shows only Ana's row when she is selected in the filter", async () => {
    renderCalendar();
    await openBoard();

    await userEvent.click(screen.getByTestId("botao-pessoa-ana"));

    expect(screen.getByTestId("linha-profissional-ana")).toBeTruthy();
    expect(screen.queryByTestId("linha-profissional-bruno")).toBeNull();
  });
});

describe("Staff board — available only with at least two staff members", () => {
  it("hides 'Board' for one staff member and keeps the other three views", () => {
    renderCalendar({ pessoas: [ANA] });

    expect(screen.queryByTestId("visao-quadro")).toBeNull();
    expect(screen.getByTestId("visao-dia")).toBeTruthy();
    expect(screen.getByTestId("visao-semana")).toBeTruthy();
    expect(screen.getByTestId("visao-mes")).toBeTruthy();
  });

  it("hides 'Board' when the staff list is empty", () => {
    renderCalendar({ pessoas: [] });

    expect(screen.queryByTestId("visao-quadro")).toBeNull();
  });

  it("shows 'Board' when there are two staff members", () => {
    renderCalendar({ pessoas: [ANA, BRUNO] });

    expect(screen.getByTestId("visao-quadro")).toBeTruthy();
  });

  it("returns to the default view if the team shrinks to one while the board is open", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    state.pessoas = [ANA, BRUNO];
    state.vivos = APPOINTMENTS;
    const { rerender } = render(calendarTree(queryClient, APPOINTMENTS, true));
    await openBoard();

    state.pessoas = [ANA];
    rerender(calendarTree(queryClient, APPOINTMENTS, true));

    expect(screen.queryByTestId("quadro-por-profissional")).toBeNull();
    expect(screen.queryByTestId("visao-quadro")).toBeNull();
    expect(screen.getByTestId("grade-da-agenda").getAttribute("data-visao")).toBe("semana");
    expect(screen.getByTestId("visao-semana").getAttribute("aria-pressed")).toBe("true");
  });
});

describe("Staff board — the clicked row determines who is booked", () => {
  it("opens Ana's panel and books on her calendar when her free slot is clicked in 'All'", async () => {
    const requestBodies: Array<Record<string, unknown>> = [];
    state.marcar = (body) => requestBodies.push(body);

    renderCalendar();
    await openBoard();
    state.consultas = [];

    const cell = screen.getByTestId("celula-ana-16:00");
    expect(cell.getAttribute("data-livre")).toBe("true");
    await userEvent.click(cell);

    // Bruno owns the event type and the filter is on All. If the clicked row
    // did not reach the panel, the name would be "Bruno Lima".
    expect(screen.getByTestId("painel-responsavel").textContent).toBe("Ana Prado");
    const openQueries = state.consultas.filter((c) => c !== null);
    expect(openQueries.length).toBeGreaterThanOrEqual(1);
    expect(openQueries.every((c) => c!.owner_user_id === ANA.id)).toBe(true);

    await userEvent.click(screen.getByTestId("painel-confirmar"));
    expect(requestBodies).toHaveLength(1);
    expect(requestBodies[0]!.owner_user_id).toBe(ANA.id);
    expect(requestBodies[0]!.event_type_id).toBe("tipo-1");
  });

  it("opens Bruno's panel when his free slot is clicked", async () => {
    const requestBodies: Array<Record<string, unknown>> = [];
    state.marcar = (body) => requestBodies.push(body);

    renderCalendar();
    await openBoard();
    await userEvent.click(screen.getByTestId("celula-bruno-16:00"));

    expect(screen.getByTestId("painel-responsavel").textContent).toBe("Bruno Lima");
    await userEvent.click(screen.getByTestId("painel-confirmar"));
    expect(requestBodies[0]!.owner_user_id).toBe(BRUNO.id);
  });

  it("disables a block with no free slot", async () => {
    renderCalendar();
    await openBoard();

    const busySlot = screen.getByTestId("celula-ana-10:00");
    expect(busySlot.getAttribute("data-livre")).toBe("false");
    expect((busySlot as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("Staff board — respects calendar permissions", () => {
  it("disables booking blocks when the user cannot book appointments", async () => {
    renderCalendar({ podeMarcar: false });
    await openBoard();

    const freeSlot = screen.getByTestId("celula-ana-16:00");
    expect(freeSlot.getAttribute("data-livre")).toBe("true");
    expect((freeSlot as HTMLButtonElement).disabled).toBe(true);
  });
});
