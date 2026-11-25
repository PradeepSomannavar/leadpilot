import { describe, expect, it } from "vitest";

import { diasDeAniversarioAgora, HORA_DE_PARABENIZAR } from "./route";

/** 12:00 UTC is 09:00 in São Paulo (UTC-3), the time to congratulate. */
const AS_NOVE_EM_SP = new Date("2026-09-14T12:00:00.000Z");

describe("diasDeAniversarioAgora", () => {
  it("na hora marcada, devolve o dia local", () => {
    expect(diasDeAniversarioAgora(AS_NOVE_EM_SP, "America/Sao_Paulo")).toEqual([914]);
  });

  it("fora da hora marcada não devolve nada — é o que faz a varredura horária agir uma vez", () => {
    const umaHoraDepois = new Date("2026-09-14T13:00:00.000Z");
    expect(diasDeAniversarioAgora(umaHoraDepois, "America/Sao_Paulo")).toEqual([]);
  });

  it("o MESMO instante age em um fuso e não em outro", () => {
    // It's the whole rule in one assertion: at 09:00 in São Paulo it's 14:00 in
    // Lisbon, and there nobody is congratulated yet.
    expect(diasDeAniversarioAgora(AS_NOVE_EM_SP, "America/Sao_Paulo")).toEqual([914]);
    expect(diasDeAniversarioAgora(AS_NOVE_EM_SP, "Europe/Lisbon")).toEqual([]);
  });

  it("o dia é o LOCAL, não o do UTC", () => {
    const as9Do15 = new Date("2026-09-15T12:00:00.000Z");
    expect(diasDeAniversarioAgora(as9Do15, "America/Sao_Paulo")).toEqual([915]);
  });

  it("em ano NÃO bissexto, 28 de fevereiro responde também pelo 29", () => {
    // 2027 isn't a leap year: whoever was born on 02/29 would never be congratulated.
    const as9De28Fev2027 = new Date("2027-02-28T12:00:00.000Z");
    expect(diasDeAniversarioAgora(as9De28Fev2027, "America/Sao_Paulo")).toEqual([228, 229]);
  });

  it("em ano bissexto, 28 de fevereiro é só o 28 — e o 29 é o 29", () => {
    // 2028 is a leap year: whoever was born on 02/29 has their day, and bringing it forward would
    // congratulate them twice.
    const as9De28Fev2028 = new Date("2028-02-28T12:00:00.000Z");
    expect(diasDeAniversarioAgora(as9De28Fev2028, "America/Sao_Paulo")).toEqual([228]);

    const as9De29Fev2028 = new Date("2028-02-29T12:00:00.000Z");
    expect(diasDeAniversarioAgora(as9De29Fev2028, "America/Sao_Paulo")).toEqual([229]);
  });

  it("2100 não é bissexto, apesar de divisível por 4", () => {
    // The century rule: divisible by 100 and not by 400. A loose `% 4 === 0`
    // would pass the whole rest of the suite and fail here.
    const as9De28Fev2100 = new Date("2100-02-28T12:00:00.000Z");
    expect(diasDeAniversarioAgora(as9De28Fev2100, "America/Sao_Paulo")).toEqual([228, 229]);
  });

  it("2000 é bissexto, porque é divisível por 400", () => {
    const as9De28Fev2000 = new Date("2000-02-28T12:00:00.000Z");
    expect(diasDeAniversarioAgora(as9De28Fev2000, "America/Sao_Paulo")).toEqual([228]);
  });

  it("a hora é a declarada, e não um literal escondido na função", () => {
    expect(HORA_DE_PARABENIZAR).toBe(9);
  });
});
