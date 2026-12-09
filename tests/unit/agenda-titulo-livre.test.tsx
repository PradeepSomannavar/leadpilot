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


vi.mock("@/hooks/calendar/useHorariosLivres", () => ({
  useAvailableSlots: () => ({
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

const TYPE = {
  id: "tipo-1",
  nome: "Consultation",
  duracaoMin: 30,
  donoId: null,
  localKind: null,
  localDetalhes: null,
};

function build(appointments: Array<Record<string, unknown>> = []) {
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
        tiposIniciais={[TYPE]}
        agendamentosIniciais={appointments as never}
        podeMarcar
      />
    </QueryClientProvider>,
  );
}


function chooseScheduleEConfirm() {
  fireEvent.click(screen.getByTestId("novo-agendamento"));
  fireEvent.click(screen.getByTestId("dia-2026-09-16"));
  fireEvent.click(screen.getByTestId("horario-10:00"));
  fireEvent.click(screen.getByTestId("confirmar-marcacao"));
}

beforeEach(() => {
  corposOfPost.length = 0;
  corposOfPatch.length = 0;

  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-09-16T12:00:00.000Z"));
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe("the free title is the name of the appointment in the calendar", () => {
  it("typed text goes in the body of the POST, like the `title` of the line", async () => {
    build();
    fireEvent.click(screen.getByTestId("novo-agendamento"));

    fireEvent.change(screen.getByTestId("titulo-do-compromisso"), {
      target: { value: "OS 1234" },
    });
    fireEvent.click(screen.getByTestId("dia-2026-09-16"));
    fireEvent.click(screen.getByTestId("horario-10:00"));
    fireEvent.click(screen.getByTestId("confirmar-marcacao"));

    await waitFor(() => expect(corposOfPost).toHaveLength(1));
    expect(corposOfPost[0]).toMatchObject({ title: "OS 1234" });

    expect(corposOfPost[0]).toMatchObject({
      event_type_id: "tipo-1",
      starts_at: "2026-09-16T13:00:00.000Z",
    });
  });

  it("surrounding spaces are trimmed — what the grid shows is what was typed", async () => {
    build();
    fireEvent.click(screen.getByTestId("novo-agendamento"));
    fireEvent.change(screen.getByTestId("titulo-do-compromisso"), {
      target: { value: "  Atendimento fulano  " },
    });
    fireEvent.click(screen.getByTestId("dia-2026-09-16"));
    fireEvent.click(screen.getByTestId("horario-10:00"));
    fireEvent.click(screen.getByTestId("confirmar-marcacao"));

    await waitFor(() => expect(corposOfPost).toHaveLength(1));
    expect(corposOfPost[0]).toMatchObject({ title: "Atendimento fulano" });
  });

  it("blank field does not send `title`: the type name remains the title", async () => {
    build();
    chooseScheduleEConfirm();

    await waitFor(() => expect(corposOfPost).toHaveLength(1));
    expect(corposOfPost[0]?.title).toBeUndefined();
  });

  it("only spaces also don't send `title` — white is white", async () => {
    build();
    fireEvent.click(screen.getByTestId("novo-agendamento"));
    fireEvent.change(screen.getByTestId("titulo-do-compromisso"), { target: { value: "   " } });
    fireEvent.click(screen.getByTestId("dia-2026-09-16"));
    fireEvent.click(screen.getByTestId("horario-10:00"));
    fireEvent.click(screen.getByTestId("confirmar-marcacao"));

    await waitFor(() => expect(corposOfPost).toHaveLength(1));
    expect(corposOfPost[0]?.title).toBeUndefined();
  });
});

describe("the agenda shows the title that came from the bank", () => {
  it("the text recorded in `title` appears on the screen, not the type name", () => {
    build([
      {
        id: "a1",
        revision: 1,
        titulo: "WO 1234 · Appointment for John",
        responsavelId: "",
        comeca: "2026-09-16T13:00:00.000Z",
        termina: "2026-09-16T13:30:00.000Z",
        origem: "ui",
        situacao: "confirmed",
      },
    ]);

    expect(screen.getAllByText("WO 1234 · Appointment for John").length).toBeGreaterThan(0);
  });
});

describe("the field belongs to CREATION — remarking does not offer it", () => {
  it("redialing opens panel with no title field: PATCH has nowhere to write it", () => {
    build([
      {
        id: "a1",
        revision: 1,
        titulo: "OS 1234",
        responsavelId: "",
        comeca: "2026-09-16T13:00:00.000Z",
        termina: "2026-09-16T13:30:00.000Z",
        origem: "ui",
        situacao: "confirmed",
      },
    ]);

    fireEvent.click(screen.getByTestId("remarcar-a1"));

    expect(screen.queryByTestId("titulo-do-compromisso")).toBeNull();
  });
});
