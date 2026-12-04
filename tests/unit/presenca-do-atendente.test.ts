import { describe, expect, it } from "vitest";

import {
  deveEmitirSinal,
  estaPresente,
  INTERVALO_DO_SINAL_SEGUNDOS,
  PRESENCA_EXPIRA_SEGUNDOS,
} from "@/lib/atendimento/presenca";
import { estaDePlantao } from "@/lib/routing/eligibility";
import { podeAssumirAgora } from "@/lib/escalacao/atendentes";

const NOW = new Date("2026-09-17T12:00:00.000Z");


function signAgo(seconds: number, nowLocal: Date = NOW): string {
  return new Date(nowLocal.getTime() - seconds * 1000).toISOString();
}

describe("the presence signal (lib/attendimento/presenca)", () => {
  it("deposit within the deadline counts as a gift; after the deadline, no", () => {
    expect(estaPresente(signAgo(0), NOW)).toBe(true);
    expect(estaPresente(signAgo(INTERVALO_DO_SINAL_SEGUNDOS), NOW)).toBe(true);

    expect(estaPresente(signAgo(PRESENCA_EXPIRA_SEGUNDOS), NOW)).toBe(true);
    expect(estaPresente(signAgo(PRESENCA_EXPIRA_SEGUNDOS + 1), NOW)).toBe(false);
  });

  it("without stamp, or illegible stamp, is never present", () => {


    expect(estaPresente(null, NOW)).toBe(false);
    expect(estaPresente(undefined, NOW)).toBe(false);
    expect(estaPresente("", NOW)).toBe(false);
    expect(estaPresente("não é uma data", NOW)).toBe(false);
  });

  it("the deadline covers a missed beat: two misses in a row still count as a present", () => {


    expect(estaPresente(signAgo(INTERVALO_DO_SINAL_SEGUNDOS * 2), NOW)).toBe(true);
    expect(estaPresente(signAgo(INTERVALO_DO_SINAL_SEGUNDOS * 3 + 1), NOW)).toBe(false);
  });

  it("the signal does NOT decide duty or eligibility: present or past due, the answer is the same", () => {
    const journey = { timezone: "America/Sao_Paulo", windows: [] };

    expect(estaDePlantao({ isAvailable: true, schedule: journey }, NOW)).toBe(true);

    const base = {
      userId: "11111111-1111-4111-8111-111111111111",
      papel: "agent" as const,
      disponivel: true,
      capacidade: 5,
      agenda: journey,
      atualizadoEm: null,
      cargaAtual: 0,
    };
    const withSignNew = { ...base, ultimoSinalEm: signAgo(5), presente: true };
    const withSignWon = { ...base, ultimoSinalEm: signAgo(60 * 60), presente: false };

    expect(podeAssumirAgora(withSignNew, NOW)).toBe(true);
    expect(podeAssumirAgora(withSignWon, NOW)).toBe(true);
  });

  it("spacing is the cost ceiling: 60s per tab, never 'every few seconds'", () => {
    expect(INTERVALO_DO_SINAL_SEGUNDOS).toBeGreaterThanOrEqual(30);
  });

  it("MEASUREMENT: an 8-hour shift with the flap open generates 480 writes — and none with the flap closed", () => {
    const SECONDS_BY_SHIFT = 8 * 60 * 60;


    function shift(ticksBySecond = 1): number {
      let lastSendIn: Date | null = null;
      let writes = 0;
      for (let s = 0; s < SECONDS_BY_SHIFT; s++) {
        const now = new Date(NOW.getTime() + s * 1000);
        for (let t = 0; t < ticksBySecond; t++) {
          if (deveEmitirSinal({ ultimoEnvioEm: lastSendIn, now })) {
            lastSendIn = now;
            writes += 1;
          }
        }
      }
      return writes;
    }


    expect(shift()).toBe(SECONDS_BY_SHIFT / INTERVALO_DO_SINAL_SEGUNDOS);
    expect(shift()).toBe(480);

    expect(shift(60)).toBe(480);

    expect(shift(0)).toBe(0);



    expect(deveEmitirSinal({ ultimoEnvioEm: null, now: NOW })).toBe(true);
    expect(
      deveEmitirSinal({
        ultimoEnvioEm: new Date(NOW.getTime() - (INTERVALO_DO_SINAL_SEGUNDOS - 1) * 1000),
        now: NOW,
      }),
    ).toBe(false);
    expect(
      deveEmitirSinal({
        ultimoEnvioEm: new Date(NOW.getTime() - INTERVALO_DO_SINAL_SEGUNDOS * 1000),
        now: NOW,
      }),
    ).toBe(true);
  });
});
