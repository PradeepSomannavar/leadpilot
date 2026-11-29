import { describe, expect, it } from "vitest";

import { diasDeAniversarioAgora, HORA_DE_PARABENIZAR } from "./route";

/** 12:00 UTC is 09:00 in São Paulo (UTC-3), the time to congratulate. */
const NINE_AM_IN_SAO_PAULO = new Date("2026-09-14T12:00:00.000Z");

describe("diasDeAniversarioAgora", () => {
  it("on the exact hour, returns the local day", () => {
    expect(diasDeAniversarioAgora(NINE_AM_IN_SAO_PAULO, "America/Sao_Paulo")).toEqual([914]);
  });

  it("outside the exact hour it returns nothing — which is what makes the hourly sweep act once", () => {
    const anHourLater = new Date("2026-09-14T13:00:00.000Z");
    expect(diasDeAniversarioAgora(anHourLater, "America/Sao_Paulo")).toEqual([]);
  });

  it("the SAME instant acts in one timezone and not in another", () => {
    // It's the whole rule in one assertion: at 09:00 in São Paulo it's 14:00 in
    // Lisbon, and there nobody is congratulated yet.
    expect(diasDeAniversarioAgora(NINE_AM_IN_SAO_PAULO, "America/Sao_Paulo")).toEqual([914]);
    expect(diasDeAniversarioAgora(NINE_AM_IN_SAO_PAULO, "Europe/Lisbon")).toEqual([]);
  });

  it("the day is the LOCAL one, not UTC's", () => {
    const as9Do15 = new Date("2026-09-15T12:00:00.000Z");
    expect(diasDeAniversarioAgora(as9Do15, "America/Sao_Paulo")).toEqual([915]);
  });

  it("in a NON-leap year, February 28 answers for the 29th too", () => {
    // 2027 isn't a leap year: whoever was born on 02/29 would never be congratulated.
    const as9De28Fev2027 = new Date("2027-02-28T12:00:00.000Z");
    expect(diasDeAniversarioAgora(as9De28Fev2027, "America/Sao_Paulo")).toEqual([228, 229]);
  });

  it("in a leap year, February 28 is only the 28th — and the 29th is the 29th", () => {
    // 2028 is a leap year: whoever was born on 02/29 has their day, and bringing it forward would
    // congratulate them twice.
    const as9De28Fev2028 = new Date("2028-02-28T12:00:00.000Z");
    expect(diasDeAniversarioAgora(as9De28Fev2028, "America/Sao_Paulo")).toEqual([228]);

    const as9De29Fev2028 = new Date("2028-02-29T12:00:00.000Z");
    expect(diasDeAniversarioAgora(as9De29Fev2028, "America/Sao_Paulo")).toEqual([229]);
  });

  it("2100 is not a leap year, despite being divisible by 4", () => {
    // The century rule: divisible by 100 and not by 400. A loose `% 4 === 0`
    // would pass the whole rest of the suite and fail here.
    const as9De28Fev2100 = new Date("2100-02-28T12:00:00.000Z");
    expect(diasDeAniversarioAgora(as9De28Fev2100, "America/Sao_Paulo")).toEqual([228, 229]);
  });

  it("2000 is a leap year, because it is divisible by 400", () => {
    const as9De28Fev2000 = new Date("2000-02-28T12:00:00.000Z");
    expect(diasDeAniversarioAgora(as9De28Fev2000, "America/Sao_Paulo")).toEqual([228]);
  });

  it("the hour is the declared one, not a literal hidden in the function", () => {
    expect(HORA_DE_PARABENIZAR).toBe(9);
  });
});
