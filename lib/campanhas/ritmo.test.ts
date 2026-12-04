import { describe, expect, it } from "vitest";

import { horaLocal, podeMandarAgora, proximaTentativa, type RitmoDaCampanha } from "./ritmo";

const TIMEZONE = "America/Sao_Paulo";

const TEN_AM = new Date("2026-09-18T13:00:00.000Z");

const ELEVEN_PM = new Date("2026-09-19T02:00:00.000Z");

const WITHOUT_PACING: RitmoDaCampanha = {
  intervaloSegundos: null,
  janelaInicioHora: null,
  janelaFimHora: null,
  tetoDiario: null,
  tetoHorario: null,
};

const STOPPED = { ultimoEnvio: null, enviadasHoje: 0, enviadasNaUltimaHora: 0 };

describe("campaign-specific pacing", () => {
  it("no configuration means no veto: unconfigured campaigns inherit the channel", () => {
    expect(podeMandarAgora(WITHOUT_PACING, STOPPED, TEN_AM, TIMEZONE)).toEqual({ pode: true });
  });

  it("daily limit closes the day", () => {
    const r = podeMandarAgora(
      { ...WITHOUT_PACING, tetoDiario: 30 },
      { ...STOPPED, enviadasHoje: 30 },
      TEN_AM,
      TIMEZONE,
    );
    expect(r.pode).toBe(false);
    if (!r.pode) expect(r.motivo).toBe("teto_diario");
  });

  it("hourly limit holds sends without closing the day", () => {
    const r = podeMandarAgora(
      { ...WITHOUT_PACING, tetoHorario: 10 },
      { ...STOPPED, enviadasNaUltimaHora: 10 },
      TEN_AM,
      TIMEZONE,
    );
    expect(r.pode).toBe(false);
    if (!r.pode) expect(r.motivo).toBe("teto_horario");
  });

  it("window uses the CHANNEL timezone, not the server timezone", () => {
    const pacing = { ...WITHOUT_PACING, janelaInicioHora: 8, janelaFimHora: 20 };
    expect(podeMandarAgora(pacing, STOPPED, TEN_AM, TIMEZONE)).toEqual({ pode: true });
    const outside = podeMandarAgora(pacing, STOPPED, ELEVEN_PM, TIMEZONE);
    expect(outside.pode).toBe(false);
    if (!outside.pode) expect(outside.motivo).toBe("fora_da_janela");


    expect(horaLocal(ELEVEN_PM, TIMEZONE)).toBe(23);
    expect(horaLocal(ELEVEN_PM, "UTC")).toBe(2);
  });

  it("END time is exclusive: exactly 20:00 is outside 08:00–20:00", () => {
    const twentySharp = new Date("2026-09-18T23:00:00.000Z");
    const r = podeMandarAgora(
      { ...WITHOUT_PACING, janelaInicioHora: 8, janelaFimHora: 20 },
      STOPPED,
      twentySharp,
      TIMEZONE,
    );
    expect(r.pode).toBe(false);
  });

  it("minimum interval counts from the last send", () => {
    const pacing = { ...WITHOUT_PACING, intervaloSegundos: 300 };
    const oneHundredSecondsAgo = new Date(TEN_AM.getTime() - 100_000);
    const r = podeMandarAgora(pacing, { ...STOPPED, ultimoEnvio: oneHundredSecondsAgo }, TEN_AM, TIMEZONE);
    expect(r.pode).toBe(false);
    if (!r.pode) {
      expect(r.motivo).toBe("intervalo");
      expect(r.detalhe).toContain("200s");
    }
    const fourHundredSecondsAgo = new Date(TEN_AM.getTime() - 400_000);
    expect(podeMandarAgora(pacing, { ...STOPPED, ultimoEnvio: fourHundredSecondsAgo }, TEN_AM, TIMEZONE).pode).toBe(true);
  });

  it("first send of the day waits for no interval", () => {
    const pacing = { ...WITHOUT_PACING, intervaloSegundos: 3600 };
    expect(podeMandarAgora(pacing, STOPPED, TEN_AM, TIMEZONE).pode).toBe(true);
  });

  it("daily limit precedes the window: today's quota exhausted is more useful than outside hours", () => {
    const r = podeMandarAgora(
      { ...WITHOUT_PACING, tetoDiario: 5, janelaInicioHora: 8, janelaFimHora: 20 },
      { ...STOPPED, enviadasHoje: 5 },
      ELEVEN_PM,
      TIMEZONE,
    );
    expect(r.pode).toBe(false);
    if (!r.pode) expect(r.motivo).toBe("teto_diario");
  });

  it("waiting is not failure: every reason returns a retry time", () => {
    const now = TEN_AM;
    expect(proximaTentativa({ pode: true }, now)).toBeNull();
    const interval = proximaTentativa({ pode: false, motivo: "intervalo", detalhe: "" }, now)!;
    const window = proximaTentativa({ pode: false, motivo: "fora_da_janela", detalhe: "" }, now)!;
    expect(interval.getTime()).toBeGreaterThan(now.getTime());

    expect(window.getTime()).toBeGreaterThan(interval.getTime());
  });
});
