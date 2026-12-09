import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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
    replace: (url: string) => window.history.replaceState(null, "", url),
    push: (url: string) => window.history.pushState(null, "", url),
    refresh: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
  }),
  usePathname: () => "/app/agenda",
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

vi.mock("@/hooks/auth/AuthProvider", () => ({
  usePermission: () => true,
  useAuth: () => ({ user: { id: "u1" }, activeOrg: { id: "o1", role: "agent" } }),
}));

const translate = Object.assign((text: string) => text, { t: (text: string) => text });
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => translate }));

vi.mock("@/hooks/i18n/useLocaleDeData", async () => {
  const { ptBR } = await import("date-fns/locale");
  return { useDateLocale: () => ptBR, useLanguageTag: () => "pt-BR" };
});

const orders = vi.hoisted(
  () => [] as Array<{ event_type_id: string } | null>,
);
vi.mock("@/hooks/calendar/useHorariosLivres", () => ({
  useAvailableSlots: (argument: { event_type_id: string } | null) => {
    orders.push(argument);
    return {
      data: { slots: [], fuso_da_regra: "America/Sao_Paulo", publicou_horarios: true },
      isError: false,
      isLoading: false,
    };
  },
}));


const appointmentsOfGrid = vi.hoisted(() => [] as Array<Record<string, unknown>>);
vi.mock("@/hooks/calendar/useAgendamentos", () => ({
  useAppointments: () => ({ data: appointmentsOfGrid, isError: false, isLoading: false }),
}));
vi.mock("@/hooks/calendar/useMarcarAgendamento", () => ({
  useBookAppointment: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/calendar/useRemarcarAgendamento", () => ({
  useRescheduleAppointment: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCancelAppointment: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRecordOutcome: () => ({ mutateAsync: vi.fn(), isPending: false }),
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

vi.mock("@/components/calendar/DetalheDoCompromisso", () => ({
  AppointmentDetail: ({ id, onClose }: { id: string | null; onClose: () => void }) =>
    id ? (
      <button data-testid="fechar-detalhe" onClick={onClose}>
        fechar
      </button>
    ) : null,
}));


const TYPES = [
  {
    id: "tipo-1",
    nome: "Support",
    duracaoMin: 30,
    donoId: null,
    localKind: null,
    localDetalhes: null,
  },
  {
    id: "tipo-2",
    nome: "Avaliação",
    duracaoMin: 45,
    donoId: null,
    localKind: null,
    localDetalhes: null,
  },
];


function build() {
  const customer = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const screenLocal = () => (
    <QueryClientProvider client={customer}>
      <CalendarClient
        fusoDaAgenda="America/Sao_Paulo"
        fusoDeApresentacao="America/Sao_Paulo"
        hojeNaOrganizacao="2026-09-16"
        googleConfigurado={false}
        faltaNoGoogle={[]}
        tiposIniciais={TYPES}
        agendamentosIniciais={[]}
        usuarioId="u-atendente"
        podeMarcar
      />
    </QueryClientProvider>
  );
  const mounted = render(screenLocal());


  return { ...mounted, navegou: () => mounted.rerender(screenLocal()) };
}


function openWith(url: string) {
  window.history.replaceState(null, "", url);
}

const buttonOfType = (id: string) => screen.getByTestId(`tipo-da-grade-${id}`);

beforeEach(() => {
  openWith("/app/agenda");
  orders.length = 0;
  appointmentsOfGrid.length = 0;
});

afterEach(cleanup);

describe("the type chosen in the grid survives reload", () => {
  it("without ?type in the URL, the default remains the first type", () => {
    build();
    expect(buttonOfType("tipo-1")).toHaveAttribute("aria-pressed", "true");
    expect(buttonOfType("tipo-2")).toHaveAttribute("aria-pressed", "false");
    const queries = orders.filter((p): p is { event_type_id: string } => p !== null);
    expect(queries).toHaveLength(1);
    expect(queries[0]!.event_type_id).toBe("tipo-1");
  });

  it("with ?tipo=tipo-2, F5 (and the deep link in another tab) paint the SAME type", () => {
    openWith("/app/agenda?tipo=tipo-2");
    build();

    expect(buttonOfType("tipo-2")).toHaveAttribute("aria-pressed", "true");
    expect(buttonOfType("tipo-1")).toHaveAttribute("aria-pressed", "false");
  });

  it("After reloading, the grid asks for the times of the chosen type, not the first", () => {
    openWith("/app/agenda?tipo=tipo-2");
    build();

    const queries = orders.filter((p): p is { event_type_id: string } => p !== null);
    expect(queries.length).toBeGreaterThan(0);


    for (const queryLocal of queries) {
      expect(queryLocal.event_type_id).toBe("tipo-2");
    }
  });

  it("choosing another type writes ?tipo= in the URL — and the next F5 falls into it", () => {
    build();
    expect(window.location.search).toBe("");

    fireEvent.click(buttonOfType("tipo-2"));

    expect(buttonOfType("tipo-2")).toHaveAttribute("aria-pressed", "true");
    expect(window.location.search).toContain("tipo=tipo-2");


    cleanup();
    orders.length = 0;
    build();
    expect(buttonOfType("tipo-2")).toHaveAttribute("aria-pressed", "true");
    for (const queryLocal of orders.filter((p) => p !== null)) {
      expect(queryLocal!.event_type_id).toBe("tipo-2");
    }
  });

  it("closing the detail of an appointment DOES NOT delete the chosen type", () => {
    openWith("/app/agenda?tipo=tipo-2&compromisso=c1");
    build();

    fireEvent.click(screen.getByTestId("fechar-detalhe"));


    expect(window.location.search).not.toContain("compromisso");


    expect(window.location.search).toContain("tipo=tipo-2");
  });

  it("opening an appointment using the grid card and closing it maintains the type", () => {
    appointmentsOfGrid.push({
      id: "c1",
      titulo: "Avaliação",
      responsavelId: "u-atendente",
      comeca: "2026-09-16T11:00:00-03:00",
      termina: "2026-09-16T11:45:00-03:00",
      origem: "ui",
      situacao: "confirmed",
    });
    openWith("/app/agenda?tipo=tipo-2");
    const screenLocal = build();

    fireEvent.click(screen.getByTestId("agendamento-c1"));

    const open = new URLSearchParams(window.location.search);
    expect(open.get("compromisso")).toBe("c1");
    expect(open.get("tipo")).toBe("tipo-2");

    screenLocal.navegou();
    expect(buttonOfType("tipo-2")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByTestId("fechar-detalhe"));

    expect(window.location.search).toBe("?tipo=tipo-2");
  });

  it("?type= of a type that no longer exists falls on the first one — the screen remains standing", () => {
    openWith("/app/agenda?tipo=que-foi-desativado");
    build();

    expect(buttonOfType("tipo-1")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("novo-agendamento")).toBeTruthy();
  });
});
