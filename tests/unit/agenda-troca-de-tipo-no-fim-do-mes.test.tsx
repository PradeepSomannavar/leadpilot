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

function Calendar({ hoje: today, publicou = true }: { hoje: string; publicou?: boolean }) {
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

function Switch({ hoje: today, temJornada: hasJourney, nomes: names }: { hoje: string; temJornada: [boolean, boolean]; nomes: [string, string] }) {
  const [i, setI] = React.useState(0);
  const ancora = ancoraLocalDoDia(today);
  const [monthOfPanel, setMonthOfPanel] = React.useState(() => startOfMonth(ancora));
  const onMonthVisible = React.useCallback((month: Date) => {
    const next = startOfMonth(month);
    setMonthOfPanel((current) => (current.getTime() === next.getTime() ? current : next));
  }, []);
  const now = new Date();
  const { de: ofValue, ate: until } = janelaDoMesVisivel(monthOfPanel, now);
  const publicou = hasJourney[i];
  return (
    <>
      <button data-testid="trocar" onClick={() => setI(1)} />
      <PainelDeMarcacao
        ancora={ancora}
        agora={now}
        tipo={names[i]}
        tipoId={`tipo-${i}`}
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

describe("change type at the end of the month (repair review dated 10/30/2026)", () => {
  it("A1: two types with the SAME name (without journey -> with journey) lights up November", () => {
    freeze("2026-10-30T19:45:00Z");
    render(<Switch hoje="2026-10-30" temJornada={[false, true]} nomes={["Consultation", "Consultation"]} />);
    act(() => { fireEvent.click(screen.getByTestId("trocar")); });
    expect(acesos()).toContain("2026-11-02");
  });

  it("A2: type change in November, back in hand for October: stays in October (no ricochet)", () => {
    freeze("2026-10-30T19:45:00Z");
    render(<Switch hoje="2026-10-30" temJornada={[true, true]} nomes={["A", "B"]} />);
    expect(acesos()).toContain("2026-11-02");
    act(() => { fireEvent.click(screen.getByTestId("trocar")); });
    act(() => { fireEvent.click(screen.getByTestId("mes-anterior")); });
    expect(screen.getByTestId("dia-2026-10-30")).toHaveAttribute("data-encaixe", "true");
    expect(acesos()).toEqual([]);
  });

  it("A3 control: only one type, returns to hand, stays", () => {
    freeze("2026-10-30T19:45:00Z");
    render(<Switch hoje="2026-10-30" temJornada={[true, true]} nomes={["A", "B"]} />);
    act(() => { fireEvent.click(screen.getByTestId("mes-anterior")); });
    expect(screen.getByTestId("dia-2026-10-30")).toHaveAttribute("data-encaixe", "true");
  });

  for (const [inst, today, prim] of [
    ["2026-11-30T21:00:00Z", "2026-11-30", "2026-12-01"],
    ["2026-12-31T20:00:00Z", "2026-12-31", "2027-01-01"],
    ["2026-11-01T12:00:00Z", "2026-11-01", "2026-11-02"],
    ["2027-03-31T21:00:00Z", "2027-03-31", "2027-04-01"],
  ] as const) {
    it(`A4 changes without journey -> with journey in ${inst}`, () => {
      freeze(inst);
      render(<Switch hoje={today} temJornada={[false, true]} nomes={["X", "Y"]} />);
      act(() => { fireEvent.click(screen.getByTestId("trocar")); });
      expect(acesos()).toContain(prim);
    });
  }
});
