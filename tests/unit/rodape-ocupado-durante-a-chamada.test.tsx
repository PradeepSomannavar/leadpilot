import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ valor: {} as Record<string, unknown> }));

vi.mock("@/components/voice/VoiceCallContext", () => ({ useVoiceCall: () => session.valor }));
vi.mock("@/hooks/contacts/useContact", () => ({ useContact: () => ({ data: undefined }) }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));

vi.mock("@/components/shell/Sidebar", () => ({ Sidebar: () => null }));
vi.mock("@/components/shell/TopBar", () => ({ TopBar: () => null }));
vi.mock("@/components/shell/BarraDeProgressoNavegacao", () => ({
  BarraDeProgressoNavegacao: () => null,
}));
vi.mock("@/components/shell/BarraInferior", () => ({ BarraInferior: () => null }));
vi.mock("@/hooks/atendimento/useSinalDePresenca", () => ({ useSinalDePresenca: () => {} }));
vi.mock("@/hooks/notifications/useInboundMessageAlerts", () => ({
  useInboundMessageAlerts: () => {},
}));
vi.mock("@/hooks/notifications/useCrmAlerts", () => ({ useCrmAlerts: () => {} }));
vi.mock("@/hooks/calls/useInboundCallAlerts", () => ({ useInboundCallAlerts: () => {} }));
vi.mock("@/lib/notifications/notify_open", () => ({ useNotifyOpenFromServiceWorker: () => {} }));

import type { ReactElement } from "react";

import { AppShell } from "@/app/app/_components/AppShell";
import { ActiveCallPanel, PAINEL_DE_CHAMADA } from "@/components/voice/ActiveCallPanel";
import {
  PISO_DO_RODAPE,
  ProvedorDaOcupacaoDoRodape,
  VARIAVEL_DA_OCUPACAO,
  ocupacaoDaPeca,
  usePecaDoRodape,
} from "@/lib/ui/rodape-ocupado";

const ACTION = "Delete node";


const SHORTCUT = { dono: "teste/atalho", distancia: 96, altura: 56 };


class ObservadorOfTest {
  static instancias: ObservadorOfTest[] = [];
  private readonly aoMedir: () => void;
  constructor(toMeasure: () => void) {
    this.aoMedir = toMeasure;
    ObservadorOfTest.instancias.push(this);
  }
  observe() {}
  disconnect() {}
  disparar() {
    this.aoMedir();
  }
}

function sessionInCall(): Record<string, unknown> {
  return {
    call: {
      id: "c1",
      contact_id: null,
      direction: "outbound",
      peer_phone: "553198966398",
      status: "connected",
      answered_at: new Date().toISOString(),
    },
    muted: false,
    connectingMedia: false,
    estadoDaMidia: "com_audio",
    midiaEmOutraAba: false,
    encerrando: false,
    toggleMute: vi.fn(),
    hangUp: vi.fn(),
    ouvirAqui: vi.fn(),
  };
}


function Screen({ aoExcluir: toDelete }: { aoExcluir: () => void }) {
  return (
    <div className="flex h-full flex-col">
      <p>o miolo da tela</p>
      <button type="button" onClick={toDelete}>
        {ACTION}
      </button>
    </div>
  );
}

function ShortcutOfTest() {
  const ancora = usePecaDoRodape(SHORTCUT);
  return <div ref={ancora} data-testid="atalho" />;
}

function tree({
  comChamada: withCall,
  comAtalho: withShortcut,
  aoExcluir: toDelete,
}: {
  comChamada: boolean;
  comAtalho: boolean;
  aoExcluir: () => void;
}): ReactElement {
  return (
    <ProvedorDaOcupacaoDoRodape>
      <AppShell sidebarCollapsed={false} podeAtender={false}>
        <Screen aoExcluir={toDelete} />
      </AppShell>
      { }
      {withShortcut ? <ShortcutOfTest /> : null}
      {withCall ? <ActiveCallPanel /> : null}
    </ProvedorDaOcupacaoDoRodape>
  );
}

function build({ comChamada: withCall = true, comAtalho: withShortcut = false } = {}) {
  session.valor = withCall ? sessionInCall() : {};
  const toDelete = vi.fn();
  const utilitarios = render(tree({ comChamada: withCall, comAtalho: withShortcut, aoExcluir: toDelete }));
  const footer = screen.getByRole("main");
  return {
    ...utilitarios,
    aoExcluir: toDelete,
    rodape: footer,
    aoExcluirPresente: () => screen.getByRole("button", { name: ACTION }),
    painel: () => screen.queryByRole("region", { name: "Call in progress" }),

    reserva: () => Number(footer.getAttribute("data-rodape-ocupado")),

    variavel: () => document.documentElement.style.getPropertyValue(VARIAVEL_DA_OCUPACAO),
    redesenhar: (options: { comChamada: boolean; comAtalho: boolean }) =>
      utilitarios.rerender(tree({ ...options, aoExcluir: toDelete })),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  ObservadorOfTest.instancias = [];
  vi.stubGlobal("ResizeObserver", ObservadorOfTest);
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.documentElement.style.removeProperty(VARIAVEL_DA_OCUPACAO);
});

describe("with the call in progress", () => {
  it("the panel occupies more than the baseboard, and the shell discounts what it occupies", () => {
    const { reserva: reservation, variavel: variable, rodape: footer } = build();
    const occupancy = ocupacaoDaPeca(PAINEL_DE_CHAMADA);



    expect(occupancy, "a peça coube no p-6: o caso deixaria de medir a #1305").toBeGreaterThan(
      PISO_DO_RODAPE,
    );

    expect(reservation()).toBeGreaterThanOrEqual(occupancy);
    expect(variable()).toBe(`${reservation()}px`);
    expect(footer.getAttribute("style") ?? "").toContain(
      `max(${PISO_DO_RODAPE}px, env(safe-area-inset-bottom, 0px), var(${VARIAVEL_DA_OCUPACAO}, 0px))`,
    );
  });

  it("footer action remains clickable", () => {
    const { aoExcluir: toDelete, aoExcluirPresente: toDeletePresent } = build();
    const action = toDeletePresent();
    expect(action).toBeEnabled();
    fireEvent.click(action);
    expect(toDelete).toHaveBeenCalledTimes(1);
  });

  it("the panel position comes from the contract, not a class of it", () => {
    const { painel: panel } = build();
    const element = panel();
    expect(element).not.toBeNull();
    expect(element!.style.bottom).toBe(`${PAINEL_DE_CHAMADA.distancia}px`);
    expect(
      element!.className,
      "o painel voltou a escrever a posição do rodapé por conta própria",
    ).not.toMatch(/(?:^|\s)bottom-\d/);
  });

  it("the reserve follows the MEASURED height — the panel that grows reserves more", () => {
    const { reserva: reservation, painel: panel } = build();
    const declarada = reservation();



    vi.spyOn(panel()!, "getBoundingClientRect").mockReturnValue({ height: 76 } as DOMRect);
    act(() => {
      for (const observador of ObservadorOfTest.instancias) observador.disparar();
    });

    expect(reservation()).toBe(PAINEL_DE_CHAMADA.distancia + 76);
    expect(reservation()).toBeGreaterThan(declarada);
  });

  it("two pieces in the same corner: the reserve is the BIGGEST, not the sum", () => {
    const { reserva: reservation } = build({ comAtalho: true });
    expect(reservation()).toBe(ocupacaoDaPeca(SHORTCUT));
    expect(reservation()).toBeLessThan(ocupacaoDaPeca(SHORTCUT) + ocupacaoDaPeca(PAINEL_DE_CHAMADA));
  });

  it("when the call ends, the reserve returns to zero", () => {
    const { reserva: reservation, redesenhar } = build();
    expect(reservation()).toBeGreaterThan(0);
    redesenhar({ comChamada: false, comAtalho: false });
    expect(reservation()).toBe(0);
  });
});

describe("when the measurement drops to zero", () => {
  it("with the piece hidden by CSS, the zero is measured: the reserve returns to the floor (#3061)", () => {
    const { reserva: reservation, painel: panel } = build();
    const element = panel()!;
    const measurement = vi.spyOn(element, "getBoundingClientRect");


    measurement.mockReturnValue({ height: 76 } as DOMRect);
    act(() => {
      for (const observador of ObservadorOfTest.instancias) observador.disparar();
    });
    expect(reservation()).toBe(PAINEL_DE_CHAMADA.distancia + 76);

    element.style.display = "none";
    measurement.mockReturnValue({ height: 0 } as DOMRect);
    act(() => {
      for (const observador of ObservadorOfTest.instancias) observador.disparar();
    });

    expect(reservation()).toBe(ocupacaoDaPeca(PAINEL_DE_CHAMADA));


    expect(reservation()).toBeGreaterThan(0);
  });

  it("without CSS hiding, zero remains 'no measurement' and the last measurement remains", () => {
    const { reserva: reservation, painel: panel } = build();
    const element = panel()!;
    const measurement = vi.spyOn(element, "getBoundingClientRect");

    measurement.mockReturnValue({ height: 76 } as DOMRect);
    act(() => {
      for (const observador of ObservadorOfTest.instancias) observador.disparar();
    });
    expect(reservation()).toBe(PAINEL_DE_CHAMADA.distancia + 76);

    measurement.mockReturnValue({ height: 0 } as DOMRect);
    act(() => {
      for (const observador of ObservadorOfTest.instancias) observador.disparar();
    });
    expect(reservation()).toBe(PAINEL_DE_CHAMADA.distancia + 76);
  });
});

describe("no call at all", () => {
  it("the shell stays exactly as it always was: no reserved lane", () => {
    const { reserva: reservation, variavel: variable, rodape: footer, painel: panel } = build({ comChamada: false });
    expect(panel()).toBeNull();
    expect(reservation()).toBe(0);
    expect(variable()).toBe("0px");
    expect(footer.getAttribute("style")).toBeNull();
  });
});
