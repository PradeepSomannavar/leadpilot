import { describe, expect, it } from "vitest";

import { progress, campaignRates, type CampaignCount } from "./metricas";

const ZERO: CampaignCount = {
  total: 0,
  elegiveis: 0,
  excluidos: 0,
  pendentes: 0,
  naFila: 0,
  enviando: 0,
  enviados: 0,
  entregues: 0,
  lidos: 0,
  responderam: 0,
  falharam: 0,
  cancelados: 0,
  optOut: 0,
};

describe("campaign rates", () => {
  it("no denominator means null, not zero: 0% differs from unknown", () => {
    expect(campaignRates(ZERO)).toEqual({
      entrega: null,
      leitura: null,
      resposta: null,
      falha: null,
      optOut: null,
    });
  });

  it("replies still count as delivered and read through timestamp-based funnel metrics", () => {
    const c: CampaignCount = {
      ...ZERO,
      total: 120,
      elegiveis: 100,
      excluidos: 20,
      enviados: 100,
      entregues: 90,
      lidos: 60,
      responderam: 20,
    };
    const t = campaignRates(c);
    expect(t.entrega).toBeCloseTo(0.9);
    expect(t.leitura).toBeCloseTo(60 / 90);
    expect(t.resposta).toBeCloseTo(0.2);
  });

  it("exclusions stay outside the denominator: dirty lists do not imply low delivery", () => {
    const c: CampaignCount = { ...ZERO, total: 200, elegiveis: 100, excluidos: 100, enviados: 100, entregues: 100 };
    expect(campaignRates(c).entrega).toBe(1);
  });

  it("failure rate uses ATTEMPTED sends, not the snapshot", () => {
    const c: CampaignCount = { ...ZERO, elegiveis: 100, enviados: 80, falharam: 20, pendentes: 0 };
    expect(campaignRates(c).falha).toBeCloseTo(0.2);
  });
});

describe("progress", () => {
  it("measures ELIGIBLE recipients: exclusions cannot stall the progress bar", () => {
    const c: CampaignCount = { ...ZERO, total: 150, elegiveis: 100, excluidos: 50, pendentes: 25, enviados: 75 };
    expect(progress(c)).toBeCloseTo(0.75);
  });

  it("PREPARED campaigns without eligible recipients are complete, not stuck at zero", () => {
    expect(progress({ ...ZERO, total: 10, elegiveis: 0, excluidos: 10 })).toBe(1);
  });

  it("unbuilt lists show 0%, never 100% — observed on a newly created draft", () => {


    expect(progress({ ...ZERO })).toBe(0);
    expect(progress({ ...ZERO, total: 0, elegiveis: 0 })).toBe(0);
  });

  it("cancelled campaigns without sends show 0%, never 100% — observed on screen", () => {


    const c: CampaignCount = { ...ZERO, total: 5, elegiveis: 5, cancelados: 5 };
    expect(progress(c)).toBe(0);

    expect(progress({ ...ZERO, total: 4, elegiveis: 4, enviados: 2, cancelados: 2 })).toBeCloseTo(0.5);
  });

  it("never exceeds 1 or falls below 0 even with out-of-sync counters", () => {
    expect(progress({ ...ZERO, total: 10, elegiveis: 10, pendentes: 30 })).toBe(0);
    expect(progress({ ...ZERO, total: 10, elegiveis: 10 })).toBe(1);
  });
});
