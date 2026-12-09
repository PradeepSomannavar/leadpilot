import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";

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
}));

const translate = Object.assign((text: string) => text, { t: (text: string) => text });
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => translate }));



vi.mock("@/hooks/i18n/useLocaleDeData", async () => {
  const { ptBR } = await import("date-fns/locale");
  return { useDateLocale: () => ptBR, useLanguageTag: () => "pt-BR" };
});

vi.mock("@/hooks/calendar/useHorariosLivres", () => ({
  useAvailableSlots: () => ({
    data: { slots: [], fuso_da_regra: "America/Sao_Paulo", publicou_horarios: true },
    isError: false,
    isLoading: false,
  }),
}));

vi.mock("@/hooks/calendar/useAgendamentos", () => ({
  useAppointments: () => ({ data: [], isError: false, isLoading: false }),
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

const recordBondOfRoute = vi.fn(() => false);
vi.mock("@/lib/calendar/vinculo-da-marcacao", () => ({
  useBookingLink: () => ({
    vinculo: { contact: null, conversation: null },
    registrarRota: recordBondOfRoute,
    reiniciar: vi.fn(),
    escolher: vi.fn(),
    escolherVinculo: vi.fn(),
  }),
}));

const TYPES = [
  {
    id: "tipo-1",
    nome: "Consultation",
    duracaoMin: 30,
    donoId: null,
    localKind: null,
    localDetalhes: null,
  },
];

function build({
  podeMarcar: canMark,
  tipos: types = TYPES,
}: {
  podeMarcar: boolean;
  tipos?: typeof TYPES;
}) {
  const customer = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={customer}>
      <CalendarClient
        fusoDaAgenda="America/Sao_Paulo"
        fusoDeApresentacao="America/Sao_Paulo"
        hojeNaOrganizacao="2026-09-16"
        googleConfigurado={false}
        faltaNoGoogle={[]}
        tiposIniciais={types}
        agendamentosIniciais={[]}


        usuarioId="u-atendente"
        podeMarcar={canMark}
      />
    </QueryClientProvider>,
  );
}

describe("Agenda — reading paper does not get 'New Schedule'", () => {
  it("viewer: no button and no reason, but the screen is still up", () => {
    build({ podeMarcar: false });
    expect(screen.getByTestId("tela-agenda")).toBeTruthy();
    expect(screen.getByTestId("grade-da-agenda")).toBeTruthy();
    expect(screen.queryByTestId("novo-agendamento")).toBeNull();
    expect(screen.queryByTestId("motivo-novo-agendamento")).toBeNull();
  });

  it("viewer without registered type: the reason doesn't even appear — the gate is the role, not the configuration", () => {
    build({ podeMarcar: false, tipos: [] });
    expect(screen.queryByTestId("motivo-novo-agendamento")).toBeNull();
    expect(screen.queryByTestId("novo-agendamento")).toBeNull();
  });

  it("agent: sees the button and sees no reason", () => {
    build({ podeMarcar: true });
    expect(screen.getByTestId("novo-agendamento")).toBeTruthy();
    expect(screen.queryByTestId("motivo-novo-agendamento")).toBeNull();
  });

  it("agent without registered type: see why — the action makes sense, it lacks configuration", () => {
    build({ podeMarcar: true, tipos: [] });
    expect(screen.getByTestId("motivo-novo-agendamento")).toBeTruthy();
  });

  it("viewer: grid is read-only, no clickable block", () => {
    const { container } = build({ podeMarcar: false });
    expect(container.querySelectorAll('[data-testid^="bloco-"]')).toHaveLength(0);
  });

  it("agent: the grid offers a clickable block — the opposite of the viewer, on the same screen", () => {
    const { container } = build({ podeMarcar: true });
    expect(container.querySelectorAll('[data-testid^="bloco-"]').length).toBeGreaterThan(0);
  });
});
