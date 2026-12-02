import { describe, expect, it } from "vitest";

import {
  distanciaEmMeses,
  mesDaChave,
  mesDoGrid,
  mesSeguinte,
} from "../e2e/helpers/agenda-mes-com-vaga";

describe("month that the mini-calendar is drawing", () => {
  it("October 2026 starts on the grid on 9/27, and the month on screen is OCTOBER", () => {
    expect(mesDoGrid("2026-09-27")).toBe("2026-10");
  });

  it("when the 1st falls on Sunday, the first cell is already the month on screen", () => {

    expect(mesDoGrid("2026-11-01")).toBe("2026-11");
  });

  it("walks up to seven days: August 2026 starts on the grid on 7/26", () => {
    expect(mesDoGrid("2026-07-26")).toBe("2026-08");
  });

  it("gets through the year without missing a month", () => {

    expect(mesDoGrid("2026-12-27")).toBe("2027-01");
  });

  it("do not confuse the tip of the following month with the month on screen", () => {

    expect(mesDaChave("2026-12-01")).toBe("2026-12");
    expect(mesDoGrid("2026-11-01")).toBe("2026-11");
  });
});

describe("navigation between months", () => {
  it("counts whole months both ways", () => {
    expect(distanciaEmMeses("2026-10", "2026-11")).toBe(1);
    expect(distanciaEmMeses("2026-10", "2026-08")).toBe(-2);
    expect(distanciaEmMeses("2026-10", "2026-10")).toBe(0);
  });

  it("crosses the turn of the year", () => {
    expect(distanciaEmMeses("2026-12", "2027-01")).toBe(1);
    expect(mesSeguinte("2026-12")).toBe("2027-01");
    expect(mesSeguinte("2026-10")).toBe("2026-11");
  });
});
