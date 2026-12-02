import { addDays, endOfMonth, startOfMonth } from "date-fns";
import { describe, expect, it } from "vitest";

import { janelaDoMesVisivel } from "./janela-do-mes-visivel";

const NOW = new Date("2026-09-17T15:00:00.000Z");

describe("visible month window", () => {
  it("the current month starts now, not on day 1", () => {
    const { de: from, ate: until } = janelaDoMesVisivel(NOW, NOW);
    expect(from).toEqual(NOW);
    expect(until).toEqual(addDays(endOfMonth(NOW), 1));
  });

  it("a future month — including two months ahead — requests the whole month", () => {
    const november = new Date("2026-11-10T12:00:00.000Z");
    const { de: from, ate: until } = janelaDoMesVisivel(november, NOW);
    expect(from).toEqual(startOfMonth(november));
    expect(until).toEqual(addDays(endOfMonth(november), 1));
  });

  it("a finished month requests itself without reversing de/ate", () => {
    const august = new Date("2026-08-10T12:00:00.000Z");
    const { de: from, ate: until } = janelaDoMesVisivel(august, NOW);
    expect(from).toEqual(startOfMonth(august));
    expect(until.getTime()).toBeGreaterThan(from.getTime());
    expect(until.getTime()).toBeLessThanOrEqual(NOW.getTime());
  });
});
