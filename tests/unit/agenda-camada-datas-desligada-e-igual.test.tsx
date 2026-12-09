import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { CalendarClient } from "@/app/app/agenda/_client";
import type { PipelineWithDates } from "@/lib/calendar/datas-dos-negocios";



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

vi.mock("@/lib/calendar/vinculo-da-marcacao", () => ({
  useBookingLink: () => ({
    vinculo: { contact: null, conversation: null },
    registrarRota: vi.fn(() => false),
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

const PIPELINES: PipelineWithDates[] = [
  {
    id: "p-viagens",
    nome: "Viagens",
    campos: [
      { key: "data_inicio", label: "Embarque" },
      { key: "data_fim", label: "Follow-up" },
    ],
  },
];

function build(pipelinesWithDates?: PipelineWithDates[]) {
  const customer = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={customer}>
      <CalendarClient
        fusoDaAgenda="America/Sao_Paulo"
        fusoDeApresentacao="America/Sao_Paulo"

        hojeNaOrganizacao="2026-03-11"
        googleConfigurado={false}
        faltaNoGoogle={[]}
        tiposIniciais={TYPES}
        agendamentosIniciais={[]}
        usuarioId="u-atendente"
        podeMarcar
        {...(pipelinesWithDates ? { funisComDatas: pipelinesWithDates } : {})}
      />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ data: {} }) })));
});

describe("Calendar — 'Business Dates' layer turned off does not change the display", () => {
  it("without funnel with date field: the Agenda is the same as before, without even the switch", () => {
    const { container } = build();
    expect(container.querySelector('[data-testid="camada-datas-dos-negocios"]')).toBeNull();
    expect(screen.getByTestId("tela-agenda")).toBeTruthy();
    expect(screen.getByTestId("grade-da-agenda")).toBeTruthy();
  });

  it("off is the same as not existing: removing the switch, HTML goes byte by byte", () => {
    const withoutLayer = build().container.innerHTML;
    const { container } = build(PIPELINES);

    const block = container.querySelector('[data-testid="camada-datas-dos-negocios"]');
    expect(block).toBeTruthy();

    expect(block!.querySelector('[data-testid="camada-datas-itens"]')).toBeNull();
    expect(block!.querySelector('[data-testid="camada-datas-campo"]')).toBeNull();
    expect(block!.querySelectorAll('[data-testid^="camada-datas-dia-"]')).toHaveLength(0);
    expect(block!.textContent?.trim()).toBe("Deal dates");


    const withoutBlock = container.cloneNode(true) as HTMLElement;
    withoutBlock.querySelector('[data-testid="camada-datas-dos-negocios"]')!.remove();
    expect(withoutBlock.innerHTML).toBe(withoutLayer);
  });

  it("When turned off, it doesn't do any search - not even to see if there is anything to show", () => {
    build(PIPELINES);


    const urls = vi.mocked(fetch).mock.calls.map(([url]) => String(url));
    expect(urls.filter((url) => url.includes("datas-dos-negocios"))).toEqual([]);
  });
});

describe("Calendar — the layer window in any browser zone", () => {

  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
    window.HTMLElement.prototype.setPointerCapture = vi.fn();
    window.HTMLElement.prototype.releasePointerCapture = vi.fn();
  });

  it.each(["America/Sao_Paulo", "America/Los_Angeles", "Asia/Tokyo"])(
    "browser in %s asks for the days that the grid draws, with the organization in São Paulo",
    async (timezone) => {
      const previous = process.env.TZ;
      process.env.TZ = timezone;
      try {

        expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(timezone);

        build(PIPELINES);

        expect(screen.getByTestId("coluna-dia-2026-03-08")).toBeTruthy();
        expect(screen.getByTestId("coluna-dia-2026-03-14")).toBeTruthy();

        await userEvent.click(screen.getByTestId("camada-datas-alternar"));
        await userEvent.click(screen.getByRole("combobox", { name: "Deal date field" }));
        await userEvent.click(await screen.findByRole("option", { name: "Embarque" }));

        const url = vi
          .mocked(fetch)
          .mock.calls.map(([target]) => String(target))
          .find((target) => target.includes("datas-dos-negocios"));
        expect(url).toContain("de=2026-03-08");
        expect(url).toContain("ate=2026-03-14");
      } finally {
        cleanup();
        process.env.TZ = previous;
      }
    },
  );
});
