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
  // `undefined` means the hook has not returned data yet. The screen falls
  // back to the first server render (`agendamentosIniciais`), as tested here.
  useAppointments: () => ({ data: undefined, isError: false, isLoading: false }),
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
    // Bruno owns this event type. Without a filter, the panel shows him and
    // the POST books on his calendar, as before.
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
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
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
    </QueryClientProvider>,
  );
}

describe("Calendar by staff member — filtered list", () => {
  it("starts on 'All' and shows appointments for both staff members", () => {
    renderCalendar();

    expect(screen.getByTestId("filtro-de-pessoas").getAttribute("data-isolada")).toBe("todos");
    expect(screen.getByTestId("agendamento-a1")).toBeTruthy();
    expect(screen.getByTestId("agendamento-b1")).toBeTruthy();
  });

  it("shows only Ana's appointments when she is selected", async () => {
    renderCalendar();

    await userEvent.click(screen.getByTestId("botao-pessoa-ana"));

    expect(screen.getByTestId("filtro-de-pessoas").getAttribute("data-isolada")).toBe("ana");
    expect(screen.getByTestId("agendamento-a1")).toBeTruthy();
    expect(screen.queryByTestId("agendamento-b1")).toBeNull();
  });

  it("restores the full list when 'All' is selected", async () => {
    renderCalendar();

    await userEvent.click(screen.getByTestId("botao-pessoa-ana"));
    expect(screen.queryByTestId("agendamento-b1")).toBeNull();

    await userEvent.click(screen.getByTestId("botao-todos"));

    expect(screen.getByTestId("filtro-de-pessoas").getAttribute("data-isolada")).toBe("todos");
    expect(screen.getByTestId("agendamento-a1")).toBeTruthy();
    expect(screen.getByTestId("agendamento-b1")).toBeTruthy();
  });

  it("shows an empty grid for staff with no appointments in the range and restores it with 'All'", async () => {
    renderCalendar({ agendamentos: [APPOINTMENTS[1]!] });

    await userEvent.click(screen.getByTestId("botao-pessoa-ana"));
    expect(screen.queryByTestId("agendamento-b1")).toBeNull();

    await userEvent.click(screen.getByTestId("botao-todos"));
    expect(screen.getByTestId("agendamento-b1")).toBeTruthy();
  });
});

describe("Calendar by staff member — permissions", () => {
  it("hides the filter and keeps the full grid visible without a team list", () => {
    renderCalendar({ pessoas: [], podeMarcar: false });

    expect(screen.queryByTestId("filtro-de-pessoas")).toBeNull();
    expect(screen.getByTestId("tela-agenda")).toBeTruthy();
    expect(screen.getByTestId("agendamento-a1")).toBeTruthy();
    expect(screen.getByTestId("agendamento-b1")).toBeTruthy();
  });
});

describe("Calendar by staff member — the filter controls the panel, slots, and POST", () => {
  it("shows the event type owner and omits the owner from the query when nobody is selected", async () => {
    renderCalendar();

    await userEvent.click(screen.getByTestId("novo-agendamento"));

    expect(screen.getByTestId("painel-responsavel").textContent).toBe("Bruno Lima");
    const lastQuery = state.consultas[state.consultas.length - 1];
    expect(lastQuery).not.toBeNull();
    // Omit the owner as required by the current contract. The route resolves it
    // using the engine's rule (`_handler.ts:96`). The regression in #3709 was a 422.
    expect(lastQuery!.owner_user_id).toBeUndefined();
  });

  it("uses Ana for the panel, calendar grid, available slots, and booking when selected", async () => {
    const corpos: Array<Record<string, unknown>> = [];
    state.marcar = (body) => corpos.push(body);

    renderCalendar();
    await userEvent.click(screen.getByTestId("botao-pessoa-ana"));

    // From here, check only requests made after selecting a staff member.
    state.consultas = [];
    await userEvent.click(screen.getByTestId("novo-agendamento"));

    expect(screen.getByTestId("painel-responsavel").textContent).toBe("Ana Prado");

    const openQueries = state.consultas.filter((c) => c !== null);
    expect(openQueries.length).toBeGreaterThanOrEqual(2);
    expect(openQueries.every((c) => c!.owner_user_id === ANA.id)).toBe(true);

    await userEvent.click(screen.getByTestId("painel-confirmar"));

    expect(corpos).toHaveLength(1);
    expect(corpos[0]!.owner_user_id).toBe(ANA.id);
    expect(corpos[0]!.event_type_id).toBe("tipo-1");
  });
});
