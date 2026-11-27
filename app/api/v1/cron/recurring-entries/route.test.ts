import { describe, expect, it } from "vitest";

import { fimDaRecorrencia } from "@/lib/financeiro/recorrencia-do-negocio";

import { competenciaDoMes, dentroDoPrazo } from "./route";

describe("competenciaDoMes", () => {
  it("o dia existe no mês, e é ele", () => {
    expect(competenciaDoMes(2026, 9, 10)).toBe("2026-09-10");
  });

  it("dia 31 em mês de 30 cai no dia 30", () => {
    expect(competenciaDoMes(2026, 9, 31)).toBe("2026-09-30");
  });

  it("dia 31 em fevereiro comum cai no dia 28", () => {
    expect(competenciaDoMes(2026, 2, 31)).toBe("2026-02-28");
  });

  it("dia 30 em fevereiro BISSEXTO cai no dia 29", () => {
    // 2028 is a leap year. If the implementation used a fixed 28 for February, this
    // case would go unnoticed and it would charge a day early every four years.
    expect(competenciaDoMes(2028, 2, 30)).toBe("2028-02-29");
  });

  it("dia 31 em mês de 31 continua sendo 31", () => {
    expect(competenciaDoMes(2026, 1, 31)).toBe("2026-01-31");
    expect(competenciaDoMes(2026, 12, 31)).toBe("2026-12-31");
  });

  it("dia 1 é sempre dia 1", () => {
    expect(competenciaDoMes(2026, 2, 1)).toBe("2026-02-01");
  });

  it("o mês e o dia saem com dois dígitos — é uma data que vai para uma coluna date", () => {
    // Without the padding, "2026-2-5" isn't an ISO date and Postgres would refuse it (or,
    // worse, some layer would read it differently).
    expect(competenciaDoMes(2026, 2, 5)).toBe("2026-02-05");
  });

  it("dezembro não vira janeiro do ano seguinte", () => {
    // The last-day calculation uses day 0 of the FOLLOWING month, and this is exactly where
    // que um off-by-one viraria 2027-01-31.
    expect(competenciaDoMes(2026, 12, 31)).toBe("2026-12-31");
  });
});

describe("dentroDoPrazo — o molde para no último mês do contrato (#3602, doc 312)", () => {
  it("sem ends_on, todo mês nasce (molde digitado à mão)", () => {
    expect(dentroDoPrazo("2099-12-05", null)).toBe(true);
  });

  it("contrato de 12 meses ganho em novembro gera 12 competências e para", () => {
    const end = fimDaRecorrencia(12, 31, new Date("2026-11-20T12:00:00Z"));
    expect(end).toBe("2027-10-31");

    const generated: string[] = [];
    for (let i = 0; i < 24; i += 1) {
      const year = 2026 + Math.floor((10 + i) / 12);
      const month = ((10 + i) % 12) + 1;
      const competencia = competenciaDoMes(year, month, 31);
      if (dentroDoPrazo(competencia, end)) generated.push(competencia);
    }
    expect(generated).toHaveLength(12);
    expect(generated[0]).toBe("2026-11-30");
    expect(generated.at(-1)).toBe("2027-10-31");
  });
});
