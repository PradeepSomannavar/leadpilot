import { describe, expect, it } from "vitest";

import { summarizeDailyDashboard, type DashboardBooking } from "./daily-dashboard";

const BRASILIA = "America/Sao_Paulo";

function reservation(over: Partial<DashboardBooking> & { id: string }): DashboardBooking {
  return {
    inicio: "2026-11-08T13:00:00.000Z",
    fim: "2026-11-08T14:00:00.000Z",
    situacao: "confirmed",
    turmaId: "turma-a",
    turma: "Manhã",
    capacidade: 8,
    pessoas: 1,
    ...over,
  };
}

describe("summarize daily dashboard", () => {
  it("(a) sums expected people using party_size, keeping each class's capacity separate", () => {
    const dashboard = summarizeDailyDashboard("2026-11-08", BRASILIA, [
      reservation({ id: "r1", turmaId: "turma-a", turma: "Manhã", capacidade: 8, pessoas: 2 }),
      reservation({ id: "r2", turmaId: "turma-a", turma: "Manhã", capacidade: 8, pessoas: 1 }),
      reservation({ id: "r3", turmaId: "turma-b", turma: "Tarde", capacidade: 4, pessoas: 3, situacao: "pending" }),
    ]);

    expect(dashboard.linhas).toHaveLength(2);
    const [morning, afternoon] = dashboard.linhas;
    expect(morning).toMatchObject({ turmaId: "turma-a", capacidade: 8, reservas: 2, pessoasEsperadas: 3, confirmadas: 2 });
    expect(afternoon).toMatchObject({ turmaId: "turma-b", capacidade: 4, reservas: 1, pessoasEsperadas: 3, confirmadas: 0 });

    expect(dashboard.totais.pessoasEsperadas).toBe(6);
    expect(dashboard.totais.capacidade).toBe(12);
    expect(dashboard.totais.pessoasEsperadas).not.toBe(dashboard.totais.capacidade);
  });

  it("(b) confirmed percentage with 0, 1, and 3 reservations", () => {
    expect(summarizeDailyDashboard("2026-11-08", BRASILIA, []).totais.percentual).toBeNull();

    const one = summarizeDailyDashboard("2026-11-08", BRASILIA, [reservation({ id: "r1" })]);
    expect(one.totais).toMatchObject({ reservas: 1, confirmadas: 1, percentual: 100 });

    const three = summarizeDailyDashboard("2026-11-08", BRASILIA, [
      reservation({ id: "r1", situacao: "confirmed" }),
      reservation({ id: "r2", situacao: "confirmed" }),
      reservation({ id: "r3", situacao: "pending" }),
    ]);
    expect(three.totais).toMatchObject({ reservas: 3, confirmadas: 2, percentual: 67 });

    const oneOfThree = summarizeDailyDashboard("2026-11-08", BRASILIA, [
      reservation({ id: "r1", situacao: "confirmed" }),
      reservation({ id: "r2", situacao: "pending" }),
      reservation({ id: "r3", situacao: "pending" }),
    ]);
    expect(oneOfThree.totais.percentual).toBe(33);
  });

  it("(c) an empty day returns an empty structure and explicit percentage — no division by zero", () => {
    const dashboard = summarizeDailyDashboard("2026-11-08", BRASILIA, []);
    expect(dashboard).toMatchObject({ dia: "2026-11-08", fuso: BRASILIA, vazio: true, linhas: [] });
    expect(dashboard.linhas).toEqual([]);
    expect(dashboard.totais).toEqual({
      turmas: 0,
      reservas: 0,
      pessoasEsperadas: 0,
      confirmadas: 0,
      capacidade: 0,
      percentual: null,
    });
    expect(Number.isNaN(dashboard.totais.percentual as unknown as number)).toBe(false);
  });

  it("(d) the day belongs to the ORGANIZATION: 23:00 Brasília falls on the right day, 00:30 does not", () => {
    const dashboard = summarizeDailyDashboard("2026-11-08", BRASILIA, [
      reservation({ id: "r-noite", inicio: "2026-11-09T02:00:00.000Z", fim: "2026-11-09T03:00:00.000Z" }),
      reservation({ id: "r-madrugada", inicio: "2026-11-09T03:30:00.000Z", fim: "2026-11-09T04:30:00.000Z" }),
      reservation({ id: "r-vespera", inicio: "2026-11-08T02:00:00.000Z", fim: "2026-11-08T03:00:00.000Z" }),
    ]);

    expect(dashboard.totais.reservas).toBe(1);
    expect(dashboard.linhas[0]?.inicio).toBe("2026-11-09T02:00:00.000Z");

    const next = summarizeDailyDashboard("2026-11-09", BRASILIA, [
      reservation({ id: "r-madrugada", inicio: "2026-11-09T03:30:00.000Z", fim: "2026-11-09T04:30:00.000Z" }),
    ]);
    expect(next.totais.reservas).toBe(1);
  });

  it("cancelled and no_show are not daily reservations — neither inflates the denominator or people", () => {
    const dashboard = summarizeDailyDashboard("2026-11-08", BRASILIA, [
      reservation({ id: "r1", situacao: "confirmed" }),
      reservation({ id: "r2", situacao: "cancelled", pessoas: 5 }),
      reservation({ id: "r3", situacao: "no_show", pessoas: 5 }),
    ]);
    expect(dashboard.totais).toMatchObject({ reservas: 1, pessoasEsperadas: 1, confirmadas: 1, percentual: 100 });
  });
});
