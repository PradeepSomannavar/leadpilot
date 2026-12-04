import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { startOfMonth } from "date-fns";
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PainelDeMarcacao } from "@/components/agenda/PainelDeMarcacao";
import type { HorarioLivre } from "@/components/agenda/tipos";
import { janelaDoMesVisivel } from "@/lib/agenda/janela-do-mes-visivel";
import { ancoraLocalDoDia } from "@/lib/agenda/semana-semente";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function timesOfSeed(now: Date, ofValue: Date, until: Date): Record<string, HorarioLivre[]> {
  const map: Record<string, HorarioLivre[]> = {};
  const notice = now.getTime() + 60 * 60_000;
  const firstDay = new Date(Date.UTC(ofValue.getUTCFullYear(), ofValue.getUTCMonth(), ofValue.getUTCDate() - 1));
  for (let t = firstDay.getTime(); t < until.getTime() + 86_400_000; t += 86_400_000) {
    const day = new Date(t);
    const week = day.getUTCDay();
    if (week === 0 || week === 6) continue;
    const key = day.toISOString().slice(0, 10);
    for (let min = 9 * 60; min < 18 * 60; min += 30) {
      const start = new Date(
        Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 3 + Math.floor(min / 60), min % 60),
      );
      if (start.getTime() < notice || start < ofValue || start >= until) continue;
      const label = `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
      (map[key] ??= []).push({ instante: start.toISOString(), rotulo: label });
    }
  }
  return map;
}

function Calendar({ hoje: today, publicou = true, erro: error = false }: { hoje: string; publicou?: boolean; erro?: boolean }) {
  const ancora = ancoraLocalDoDia(today);
  const [monthOfPanel, setMonthOfPanel] = React.useState(() => startOfMonth(ancora));
  const onMonthVisible = React.useCallback((month: Date) => {
    const next = startOfMonth(month);
    setMonthOfPanel((current) => (current.getTime() === next.getTime() ? current : next));
  }, []);
  const now = new Date();
  const { de: ofValue, ate: until } = janelaDoMesVisivel(monthOfPanel, now);
  return (
    <PainelDeMarcacao
      ancora={ancora}
      agora={now}
      responsavel={{ id: "p1", nome: "Ana", trilha: 1 }}
      fuso="America/Sao_Paulo"
      horariosPorDia={publicou ? timesOfSeed(now, ofValue, until) : {}}
      publicouHorarios={publicou}
      erroAoCarregar={error}
      mesCarregado={monthOfPanel}
      onMesVisivel={onMonthVisible}
      permiteEncaixe
      onConfirmar={vi.fn(async () => undefined)}
    />
  );
}

function freeze(instante: string) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(instante));
}

const acesos = () =>
  Array.from(document.querySelectorAll('[data-testid^="dia-"][data-disponivel="true"]')).map((el) =>
    el.getAttribute("data-testid")!.slice(4),
  );

describe("at the end of the month, after the last time, the panel opens in the following month", () => {

  const cases: Array<[string, string, string]> = [

    ["2026-09-30T20:00:00Z", "2026-09-30", "2026-10-01"],

    ["2026-10-31T15:00:00Z", "2026-10-31", "2026-11-02"],

    ["2026-12-31T20:00:00Z", "2026-12-31", "2027-01-01"],

    ["2027-02-26T21:00:00Z", "2027-02-26", "2027-03-01"],
  ];

  it.each(cases)("clock at %s → opens with %s exhausted and lights up %s", (instante, today, first) => {
    freeze(instante);
    render(<Calendar hoje={today} />);

    expect(
      acesos(),
      "o painel abriu num mês sem vaga — o próximo horário ficou escondido atrás da seta",
    ).toContain(first);
    expect(acesos().every((k) => k.slice(0, 7) === first.slice(0, 7))).toBe(true);
    expect(screen.queryByTestId("motivo-do-bloqueio")).toBeNull();
  });

  it("whoever returns the hand to today's month stays in it (no ricochet)", () => {
    freeze("2026-09-30T20:00:00Z");
    render(<Calendar hoje="2026-09-30" />);
    expect(acesos()).toContain("2026-10-01");

    act(() => {
      fireEvent.click(screen.getByTestId("mes-anterior"));
    });


    expect(screen.getByTestId("dia-2026-09-30")).toBeEnabled();
    expect(acesos()).toEqual([]);
    expect(screen.getByTestId("dia-2026-09-30")).toHaveAttribute("data-encaixe", "true");
  });
});

describe("changing type redoes the opening decision", () => {
  function CalendarWithSwitch({ hoje: today }: { hoje: string }) {
    const [type, setType] = React.useState("Support");
    const ancora = ancoraLocalDoDia(today);
    const [monthOfPanel, setMonthOfPanel] = React.useState(() => startOfMonth(ancora));
    const onMonthVisible = React.useCallback((month: Date) => {
      const next = startOfMonth(month);
      setMonthOfPanel((current) => (current.getTime() === next.getTime() ? current : next));
    }, []);
    const now = new Date();
    const { de: ofValue, ate: until } = janelaDoMesVisivel(monthOfPanel, now);

    const publicou = type === "Consulta E2E";
    return (
      <>
        <button data-testid="escolher-tipo-do-seed" onClick={() => setType("Consulta E2E")} />
        <PainelDeMarcacao
          ancora={ancora}
          agora={now}
          tipo={type}
          responsavel={{ id: "p1", nome: "Ana", trilha: 1 }}
          fuso="America/Sao_Paulo"
          horariosPorDia={publicou ? timesOfSeed(now, ofValue, until) : {}}
          publicouHorarios={publicou}
          mesCarregado={monthOfPanel}
          onMesVisivel={onMonthVisible}
          permiteEncaixe
          onConfirmar={vi.fn(async () => undefined)}
        />
      </>
    );
  }

  const cases: Array<[string, string, string]> = [
    ["2026-10-30T19:45:00Z", "2026-10-30", "2026-11-02"],

    ["2026-10-31T12:00:00Z", "2026-10-31", "2026-11-02"],
  ];

  it.each(cases)("clock at %s (day %s) → from the type without journey to the seed, it lights up %s", (instante, today, first) => {
    freeze(instante);
    render(<CalendarWithSwitch hoje={today} />);
    expect(screen.getByTestId("sem-jornada-publicada")).toBeInTheDocument();

    act(() => {
      fireEvent.click(screen.getByTestId("escolher-tipo-do-seed"));
    });

    expect(
      acesos(),
      "a troca de tipo não refez a abertura — o painel ficou no mês esgotado",
    ).toContain(first);
  });
});

describe("what does NOT change", () => {
  it("in the morning on the last day the month still has space: open it", () => {
    freeze("2026-09-30T12:00:00Z");
    render(<Calendar hoje="2026-09-30" />);

    expect(acesos()).toContain("2026-09-30");
    expect(acesos().every((k) => k.startsWith("2026-09"))).toBe(true);
  });

  it("Those who have never published a journey are not pushed back from the month: the notice is the next step", () => {
    freeze("2026-09-30T20:00:00Z");
    render(<Calendar hoje="2026-09-30" publicou={false} />);

    expect(screen.getByTestId("sem-jornada-publicada")).toBeInTheDocument();
    expect(screen.getByTestId("dia-2026-09-30")).toBeInTheDocument();
    expect(screen.queryByTestId("dia-2026-10-31")).toBeNull();
  });

  it("without knowing which month the data is from (the query did not arrive), the panel does not decide anything", () => {
    freeze("2026-09-30T20:00:00Z");
    render(
      <PainelDeMarcacao
        ancora={ancoraLocalDoDia("2026-09-30")}
        agora={new Date()}
        responsavel={{ id: "p1", nome: "Ana", trilha: 1 }}
        fuso="America/Sao_Paulo"
        horariosPorDia={{}}
        mesCarregado={null}
        onConfirmar={vi.fn(async () => undefined)}
      />,
    );

    expect(screen.queryByTestId("dia-2026-10-31")).toBeNull();
  });
});

describe("the days light up only with the times of the month on screen", () => {
  it("Changing the month does not light up the 1st day with the remainder of the old month's window", () => {
    freeze("2026-09-29T12:00:00Z");
    const now = new Date();
    const { de: ofValue, ate: until } = janelaDoMesVisivel(startOfMonth(ancoraLocalDoDia("2026-09-29")), now);
    const setembro = timesOfSeed(now, ofValue, until);

    expect(setembro["2026-10-01"]?.length).toBeGreaterThan(0);

    render(
      <PainelDeMarcacao
        ancora={ancoraLocalDoDia("2026-09-29")}
        agora={now}
        responsavel={{ id: "p1", nome: "Ana", trilha: 1 }}
        fuso="America/Sao_Paulo"
        horariosPorDia={setembro}
        mesCarregado={startOfMonth(ancoraLocalDoDia("2026-09-29"))}
        onConfirmar={vi.fn(async () => undefined)}
      />,
    );
    act(() => {
      fireEvent.click(screen.getByTestId("mes-seguinte"));
    });


    expect(acesos()).toEqual([]);
  });
});

function CalendarWithQueryFrozen({ hoje: today }: { hoje: string }) {
  const ancora = ancoraLocalDoDia(today);
  const [monthOfPanel, setMonthOfPanel] = React.useState(() => startOfMonth(ancora));

  const nowOfQuery = React.useMemo(() => new Date(), []);


  const [redesenhou, redesenhar] = React.useReducer((n: number) => n + 1, 0);
  const onMonthVisible = React.useCallback((month: Date) => {
    const next = startOfMonth(month);
    setMonthOfPanel((current) => (current.getTime() === next.getTime() ? current : next));
  }, []);
  const timesByDay = React.useMemo(() => {
    const { de: ofValue, ate: until } = janelaDoMesVisivel(monthOfPanel, nowOfQuery);
    return timesOfSeed(nowOfQuery, ofValue, until);
  }, [monthOfPanel, nowOfQuery]);
  return (
    <>
      <button data-testid="o-cliente-redesenha" onClick={redesenhar}>
        {redesenhou}
      </button>
      <PainelDeMarcacao
        ancora={ancora}
        agora={new Date()}
        responsavel={{ id: "p1", nome: "Ana", trilha: 1 }}
        fuso="America/Sao_Paulo"
        horariosPorDia={timesByDay}
        publicouHorarios
        mesCarregado={monthOfPanel}
        onMesVisivel={onMonthVisible}
        permiteEncaixe
        onConfirmar={vi.fn(async () => undefined)}
      />
    </>
  );
}

describe("the month runs out with the screen open and the opening is reviewed", () => {
  it("Friday 10/30: consultation at 4:28 pm, clock at 8:00 pm — October is over and the panel opens in November", () => {
    freeze("2026-10-30T19:28:00Z");
    render(<CalendarWithQueryFrozen hoje="2026-10-30" />);


    expect(acesos()).toEqual(["2026-10-30"]);

    act(() => {
      vi.setSystemTime(new Date("2026-10-30T23:00:00Z"));
    });
    act(() => {
      fireEvent.click(screen.getByTestId("o-cliente-redesenha"));
    });

    expect(
      acesos(),
      "o painel ficou em outubro com um horário que já passou — o mês acabou e a decisão não foi revista",
    ).not.toContain("2026-10-30");
    expect(acesos()).toContain("2026-11-02");
    expect(acesos().every((k) => k.startsWith("2026-11"))).toBe(true);
    expect(screen.queryByTestId("motivo-do-bloqueio")).toBeNull();
  });

  it("in the morning today's month still has a vacancy: the panel opens on it and doesn't jump", () => {
    freeze("2026-10-30T12:00:00Z");
    render(<CalendarWithQueryFrozen hoje="2026-10-30" />);

    expect(acesos()).toContain("2026-10-30");
    expect(acesos().every((k) => k.startsWith("2026-10"))).toBe(true);
  });

  it("whoever went to the next month by hand remains there when today's month runs out", () => {
    freeze("2026-10-30T19:28:00Z");
    render(<CalendarWithQueryFrozen hoje="2026-10-30" />);
    act(() => {
      fireEvent.click(screen.getByTestId("mes-seguinte"));
    });
    expect(acesos().every((k) => k.startsWith("2026-11"))).toBe(true);

    act(() => {
      vi.setSystemTime(new Date("2026-10-30T23:00:00Z"));
    });
    act(() => {
      fireEvent.click(screen.getByTestId("o-cliente-redesenha"));
    });


    expect(acesos()).toContain("2026-11-02");
    expect(acesos().every((k) => k.startsWith("2026-11"))).toBe(true);
  });
});

describe("only the answer that decides spends the opening decision", () => {
  it("in the same type, without working hours and then with working hours, on the last working day in the afternoon, go to the next month", () => {

    freeze("2026-10-30T20:00:00Z");
    const { rerender } = render(<Calendar hoje="2026-10-30" publicou={false} />);
    expect(screen.getByTestId("sem-jornada-publicada")).toBeInTheDocument();


    rerender(<Calendar hoje="2026-10-30" publicou />);

    expect(
      acesos(),
      "o painel ficou em outubro: a resposta sem jornada gastou a decisão de abertura",
    ).toContain("2026-11-02");
    expect(screen.queryByTestId("motivo-do-bloqueio")).toBeNull();
  });

  it("with the decision pending (error), whoever goes back and forth with the hand using the arrows stays where they came back", () => {
    freeze("2026-10-30T20:00:00Z");
    const { rerender } = render(<Calendar hoje="2026-10-30" erro />);

    act(() => {
      fireEvent.click(screen.getByTestId("mes-seguinte"));
    });
    act(() => {
      fireEvent.click(screen.getByTestId("mes-anterior"));
    });


    rerender(<Calendar hoje="2026-10-30" />);

    expect(acesos(), "a resposta atrasada ricocheteou a pessoa para novembro").toEqual([]);
    expect(screen.getByTestId("dia-2026-10-30")).toHaveAttribute("data-encaixe", "true");
  });
});
