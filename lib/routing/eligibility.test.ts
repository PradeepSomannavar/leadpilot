import { describe, expect, it } from "vitest";

import { estaDePlantao, isAttendantEligible, isWithinSchedule } from "./eligibility";
import { availabilityScheduleSchema } from "@/lib/schemas/routing";

// Seg 2026-07-13 14:00 America/Sao_Paulo (UTC-03) == 17:00Z. dow=1 (segunda).
const MON_1400_BRT = new Date("2026-07-13T17:00:00Z");
// Seg 2026-07-13 19:00 BRT == 22:00Z (fora de uma janela 08:00–18:00).
const MON_1900_BRT = new Date("2026-07-13T22:00:00Z");

const schedule8to18Mon = availabilityScheduleSchema.parse({
  timezone: "America/Sao_Paulo",
  windows: [{ dow: 1, start: "08:00", end: "18:00" }],
});

describe("isWithinSchedule (tz-aware)", () => {
  it("dentro da janela (seg 14:00 BRT, janela seg 08–18) ⇒ true", () => {
    expect(isWithinSchedule(schedule8to18Mon, MON_1400_BRT)).toBe(true);
  });

  it("fora da janela (seg 19:00 BRT, janela seg 08–18) ⇒ false", () => {
    expect(isWithinSchedule(schedule8to18Mon, MON_1900_BRT)).toBe(false);
  });

  it("dia sem janela (mesma hora mas janela só seg — testado terça) ⇒ false", () => {
    // Ter 2026-07-14 14:00 BRT == 17:00Z, dow=2 — sem janela ⇒ inelegível.
    const tue1400 = new Date("2026-07-14T17:00:00Z");
    expect(isWithinSchedule(schedule8to18Mon, tue1400)).toBe(false);
  });

  it("windows vazio (default '{}') ⇒ sem restrição (24/7) ⇒ true", () => {
    expect(isWithinSchedule({ timezone: "America/Sao_Paulo", windows: [] }, MON_1900_BRT)).toBe(
      true,
    );
  });
});

describe("isAttendantEligible (§5: disponível ∧ horário ∧ folga)", () => {
  const base = { isAvailable: true, capacity: 5, currentLoad: 2, schedule: schedule8to18Mon };

  it("disponível + dentro da janela + com folga (2/5) ⇒ elegível", () => {
    expect(isAttendantEligible(base, MON_1400_BRT)).toBe(true);
  });

  it("fora da janela (seg 19h) ⇒ NÃO elegível", () => {
    expect(isAttendantEligible(base, MON_1900_BRT)).toBe(false);
  });

  it("capacidade cheia (carga 5 == capacity 5) ⇒ NÃO elegível", () => {
    expect(isAttendantEligible({ ...base, currentLoad: 5 }, MON_1400_BRT)).toBe(false);
  });

  it("carga acima da capacidade (6 > 5) ⇒ NÃO elegível", () => {
    expect(isAttendantEligible({ ...base, currentLoad: 6 }, MON_1400_BRT)).toBe(false);
  });

  it("offline (is_available=false), mesmo com folga e no horário ⇒ NÃO elegível", () => {
    expect(isAttendantEligible({ ...base, isAvailable: false }, MON_1400_BRT)).toBe(false);
  });
});

describe("estaDePlantao — a regra inteira, com clock injetado", () => {
  const JORNADA = {
    timezone: "America/Sao_Paulo",
    // Segunda, 08:00–18:00.
    windows: [{ dow: 1, start: "08:00", end: "18:00" }],
  };
  // Segunda, 12:00 em São Paulo (UTC-3).
  const DENTRO = new Date("2026-09-14T15:00:00Z");
  // Segunda, 22:00 em São Paulo — mesma segunda, fora da janela.
  const FORA = new Date("2026-09-15T01:00:00Z");

  it("chave desligada ⇒ off, com jornada ou sem ela — decisão de gente vence tudo", () => {
    expect(estaDePlantao({ isAvailable: false, schedule: JORNADA }, DENTRO)).toBe(false);
    expect(estaDePlantao({ isAvailable: false, schedule: null }, DENTRO)).toBe(false);
  });

  it("ligado SEM jornada publicada ⇒ 24/7", () => {
    expect(estaDePlantao({ isAvailable: true, schedule: null }, DENTRO)).toBe(true);
    expect(estaDePlantao({ isAvailable: true, schedule: null }, FORA)).toBe(true);
    expect(estaDePlantao({ isAvailable: true, schedule: { timezone: "America/Sao_Paulo", windows: [] } }, FORA)).toBe(true);
  });

  it("ligado COM jornada ⇒ on dentro dela", () => {
    expect(estaDePlantao({ isAvailable: true, schedule: JORNADA }, DENTRO)).toBe(true);
  });

  it("ligado COM jornada ⇒ off fora dela, SEM ninguém desligar nada", () => {
    expect(estaDePlantao({ isAvailable: true, schedule: JORNADA }, FORA)).toBe(false);
  });

  it("RELIGA SOZINHO: a MESMA linha do banco, dois instantes, duas respostas", () => {
    const linha = { isAvailable: true, schedule: JORNADA };
    expect(estaDePlantao(linha, FORA)).toBe(false);
    // Segunda seguinte, 09:00 em São Paulo.
    expect(estaDePlantao(linha, new Date("2026-09-21T12:00:00Z"))).toBe(true);
  });

  it("é a MESMA conta do roteador, sem a capacidade — tela e motor não divergem", () => {
    // O defeito de origem foi a tela ler uma coisa (presença) e o motor outra
    // (jornada). Este caso prende as duas na mesma resposta.
    for (const [linha, now] of [
      [{ isAvailable: true, schedule: JORNADA }, DENTRO],
      [{ isAvailable: true, schedule: JORNADA }, FORA],
      [{ isAvailable: false, schedule: JORNADA }, DENTRO],
      [{ isAvailable: true, schedule: null }, FORA],
    ] as const) {
      expect(
        isAttendantEligible({ ...linha, capacity: 5, currentLoad: 0 }, now),
        JSON.stringify({ linha, now }),
      ).toBe(estaDePlantao(linha, now));
    }
  });
});
