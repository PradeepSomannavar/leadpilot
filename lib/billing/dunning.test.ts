import { describe, expect, it } from "vitest";

import { decideDunning, type DunningSubscription, type DunningOrganization } from "./dunning";

const NOW = new Date("2026-10-10T12:00:00Z");
const TIME = 3_600_000;
const has = (hours: number) => new Date(NOW.getTime() - hours * TIME);
const inLocal = (hoursLocal: number) => new Date(NOW.getTime() + hoursLocal * TIME);

const ACTIVE: DunningOrganization = { status: "active", suspendedKind: null };
const SUSPENDED_BY_BILLING: DunningOrganization = { status: "suspended", suspendedKind: "cobranca" };
const SUSPENDED_ADMINISTRATIVE: DunningOrganization = { status: "suspended", suspendedKind: "administrativa" };
const REDACTED: DunningOrganization = { status: "redacted", suspendedKind: "cobranca" };

function a(p: Partial<DunningSubscription> = {}): DunningSubscription {
  return {
    estado: "ativa", temProvedor: true, cancelaNoFim: false, assinaturasVivas: 1, trialAte: null,
    vencidaDesde: null, proximoVencimento: null, prazoExtraAte: null, ultimoAviso: null, ultimoAvisoEm: null,
    relidaEm: has(0.25), entradaPendente: false, ...p,
  };
}
const decide = (x: DunningSubscription, org: DunningOrganization = ACTIVE, tolerance = 7) => decideDunning(x, org, NOW, tolerance);

const withNoticeFinal = (days: number, hoursLocal2: number, p: Partial<DunningSubscription> = {}) =>
  a({ estado: "em_atraso", vencidaDesde: has(days * 24), ultimoAviso: "suspende_em_breve", ultimoAvisoEm: has(hoursLocal2), ...p });

describe("No debt", () => {
  it("Current and active organization: nothing; valid open boleto arrives as active", () => {
    expect(decide(a()).acao).toEqual({ tipo: "nada" });
  });

  it("A free trial ending in 2 days without a subscription warns trial_acabando with end date", () => {
    const d = decide(a({ estado: "trial", temProvedor: false, assinaturasVivas: 0, trialAte: inLocal(48), relidaEm: null }));
    expect(d.acao).toEqual({ tipo: "avisar", aviso: "trial_acabando", debitoDesde: null, data: inLocal(48), origem: "teste" });
  });

  it("A free trial with the first provider charge already scheduled gets no trial_acabando", () => {
    expect(decide(a({ estado: "trial", trialAte: inLocal(48), assinaturasVivas: 1 })).acao).toEqual({ tipo: "nada" });
  });

  it("Canceled with a paid period still running: nothing", () => {
    expect(decide(a({ estado: "cancelada", proximoVencimento: inLocal(24 * 10) })).acao).toEqual({ tipo: "nada" });
  });
});

describe("Debt and notices", () => {
  it("⭐ An expired trial without a provider becomes em_atraso from trial end and immediately issues final notice without tolerance", () => {
    const d = decide(a({ estado: "trial", temProvedor: false, assinaturasVivas: 0, trialAte: has(24), relidaEm: null }));
    expect(d.estado).toBe("em_atraso");
    expect(d.gravarVencidaDesde).toEqual(has(24));
    expect(d.acao).toEqual({ tipo: "avisar", aviso: "suspende_em_breve", debitoDesde: has(24), data: inLocal(48), origem: "teste" });
  });

  it("Overdue for 1 day without notice: expiry notice with the debt date", () => {
    expect(decide(a({ estado: "em_atraso", vencidaDesde: has(24) })).acao).toEqual({
      tipo: "avisar", aviso: "venceu", debitoDesde: has(24), data: has(24), origem: "atraso",
    });
  });

  it("Two days before the limit: final notice with suspension no earlier than 48 h", () => {
    const d = decide(a({ estado: "em_atraso", vencidaDesde: has(24 * 6), ultimoAviso: "venceu", ultimoAvisoEm: has(24 * 5) }));
    expect(d.acao).toEqual({ tipo: "avisar", aviso: "suspende_em_breve", debitoDesde: has(24 * 6), data: inLocal(48), origem: "atraso" });
  });

  it("Overdue without vencida_desde on an old row stores now as debt start", () => {
    expect(decide(a({ estado: "em_atraso" })).gravarVencidaDesde).toEqual(NOW);
  });

  it("Canceled with an expired paid period goes directly to final notice without tolerance", () => {
    expect(decide(a({ estado: "cancelada", proximoVencimento: has(1) })).acao).toEqual({
      tipo: "avisar", aviso: "suspende_em_breve", debitoDesde: has(1), data: inLocal(48), origem: "cancelamento",
    });
  });

  it("Canceled without a known period starts and stores debt now", () => {
    const d = decide(a({ estado: "cancelada" }));
    expect(d.gravarVencidaDesde).toEqual(NOW);
    expect(d.acao).toMatchObject({ tipo: "avisar", aviso: "suspende_em_breve", origem: "cancelamento" });
  });
});

describe("Suspension", () => {
  it("⭐ Past the limit and 49 h after final notice: suspends", () => {
    expect(decide(withNoticeFinal(8, 49)).acao).toEqual({ tipo: "suspender", debitoDesde: has(24 * 8), origem: "atraso" });
  });

  it("⭐ 47 h 59 min after final notice does not suspend — 48 elapsed hours, not calendar days", () => {
    expect(decide(withNoticeFinal(8, 47 + 59 / 60)).acao).toEqual({ tipo: "nada" });
  });

  it("A read older than 1 h blocks suspension", () => {
    expect(decide(withNoticeFinal(8, 49, { relidaEm: has(2) })).acao).toEqual({ tipo: "nada" });
  });

  it("Without a provider there is no required read: suspends", () => {
    expect(decide(withNoticeFinal(8, 49, { temProvedor: false, relidaEm: null })).acao.tipo).toBe("suspender");
  });

  it("⭐ Configured tolerance 0 uses threshold 5: 4 overdue days do not suspend", () => {
    expect(decide(withNoticeFinal(4, 49), ACTIVE, 0).acao).toEqual({ tipo: "nada" });
  });

  it("An extension until tomorrow prevents suspension", () => {
    expect(decide(withNoticeFinal(10, 72, { prazoExtraAte: inLocal(24) })).acao).toEqual({ tipo: "nada" });
  });

  it("⭐ Payment after last month's final notice with late dunning first warns again and suspends only 48 h later", () => {
    const debt = { estado: "em_atraso" as const, vencidaDesde: has(24 * 10), ultimoAviso: "suspende_em_breve" as const };
    expect(decide(a({ ...debt, ultimoAvisoEm: has(24 * 40) })).acao).toMatchObject({ tipo: "avisar", aviso: "suspende_em_breve" });
    expect(decide(a({ ...debt, ultimoAvisoEm: has(49) })).acao.tipo).toBe("suspender");
  });
});

describe("⭐ Expired trial × overdue subscription: tolerance protects only customers who paid (#2753)", () => {
  const endOfTest = has(24 * 6);
  const trialExpired = (p: Partial<DunningSubscription> = {}) =>
    a({ estado: "trial", temProvedor: false, assinaturasVivas: 0, trialAte: endOfTest, relidaEm: null, ...p });

  it("⭐ Unpaid trial with tolerance 7 or 30 has the SAME result: final notice now, suspension in 48 h", () => {
    const expected = { tipo: "avisar", aviso: "suspende_em_breve", debitoDesde: endOfTest, data: inLocal(48), origem: "teste" } as const;
    expect(decide(trialExpired(), ACTIVE, 7).acao).toEqual(expected);
    expect(decide(trialExpired(), ACTIVE, 30).acao).toEqual(expected);
  });

  it("⭐ Unpaid trial 49 h after final notice suspends even with tolerance 30", () => {
    const d = trialExpired({ ultimoAviso: "suspende_em_breve", ultimoAvisoEm: has(49) });
    expect(decide(d, ACTIVE, 30).acao).toEqual({ tipo: "suspender", debitoDesde: endOfTest, origem: "teste" });
  });

  it("Unpaid trial 47 h 59 min after final notice does NOT suspend — 48 h still applies", () => {
    const d = trialExpired({ ultimoAviso: "suspende_em_breve", ultimoAvisoEm: has(47 + 59 / 60) });
    expect(decide(d, ACTIVE, 30).acao).toEqual({ tipo: "nada" });
  });

  it("Expired trial with checkout completed but no live provider subscription owes trial debt, not payment debt", () => {
    const d = a({ estado: "em_atraso", temProvedor: true, assinaturasVivas: 0, trialAte: endOfTest, vencidaDesde: endOfTest });
    expect(decide(d, ACTIVE, 30).acao).toEqual({
      tipo: "avisar", aviso: "suspende_em_breve", debitoDesde: endOfTest, data: inLocal(48), origem: "teste",
    });
  });

  it("⭐ An overdue paid subscription still follows configured tolerance: 7 suspends, 30 waits", () => {
    const delay = withNoticeFinal(10, 49);
    expect(decide(delay, ACTIVE, 7).acao).toEqual({ tipo: "suspender", debitoDesde: has(24 * 10), origem: "atraso" });
    expect(decide(delay, ACTIVE, 30).acao).toEqual({ tipo: "nada" });
  });

  it("⭐ A trial ending with the first boleto/PIX open at Asaas waits for tolerance", () => {
    const d = a({ estado: "em_atraso", temProvedor: true, assinaturasVivas: 1, trialAte: has(1), vencidaDesde: has(1) });
    expect(decide(d, ACTIVE, 7).acao).toEqual({ tipo: "avisar", aviso: "venceu", debitoDesde: has(1), data: has(1), origem: "atraso" });
    const withNotice = { ...d, vencidaDesde: has(50), trialAte: has(50), ultimoAviso: "suspende_em_breve" as const, ultimoAvisoEm: has(49) };
    expect(decide(withNotice, ACTIVE, 7).acao).toEqual({ tipo: "nada" });
  });

  it("Paid entry suspended pending first payment gets no delinquency notice", () => {
    const created = has(0.1);
    const d = decide(a({ estado: "trial", temProvedor: false, assinaturasVivas: 0, trialAte: created, relidaEm: null, entradaPendente: true }), SUSPENDED_BY_BILLING);
    expect(d.acao).toEqual({ tipo: "nada" });
  });

  it("⭐ Unpaid paid-entry access reactivated by extension suspends again after deadline and final notice", () => {
    const d = a({
      estado: "em_atraso", temProvedor: false, assinaturasVivas: 0, trialAte: has(24 * 10), vencidaDesde: has(24 * 10),
      prazoExtraAte: has(24 * 3), ultimoAviso: "suspende_em_breve", ultimoAvisoEm: has(49), relidaEm: null, entradaPendente: true,
    });
    expect(decide(d, ACTIVE, 7).acao).toEqual({ tipo: "suspender", debitoDesde: has(24 * 10), origem: "atraso" });
  });

  it("A subscription with a past trial and new debt, vencida_desde different from trial end, uses normal tolerance", () => {
    expect(decide(withNoticeFinal(6, 49, { trialAte: has(24 * 60) }), ACTIVE, 7).acao).toEqual({ tipo: "nada" });
  });
});

describe("Suspension type governs", () => {
  it("Paid and billing-suspended: reactivates for active or ongoing trial state", () => {
    expect(decide(a(), SUSPENDED_BY_BILLING).acao).toEqual({ tipo: "reativar" });
    expect(decide(a({ estado: "trial", trialAte: inLocal(24) }), SUSPENDED_BY_BILLING).acao).toEqual({ tipo: "reativar" });
  });

  it("Billing-suspended and still owing with notice under 7 days old: nothing", () => {
    expect(decide(withNoticeFinal(9, 60), SUSPENDED_BY_BILLING).acao).toEqual({ tipo: "nada" });
  });

  it("⭐ Billing-suspended and owing with notice over 7 days old gets a suspended reminder to recover revenue", () => {
    const debtLocal = a({ estado: "em_atraso", vencidaDesde: has(24 * 20), ultimoAviso: "suspensa", ultimoAvisoEm: has(24 * 7 + 1) });
    expect(decide(debtLocal, SUSPENDED_BY_BILLING).acao).toEqual({
      tipo: "avisar", aviso: "suspensa", debitoDesde: has(24 * 7), data: has(24 * 20), origem: "atraso",
    });
  });

  it("⭐ Administrative suspension neither reactivates nor warns", () => {
    expect(decide(a(), SUSPENDED_ADMINISTRATIVE).acao).toEqual({ tipo: "nada" });
    expect(decide(a({ estado: "em_atraso", vencidaDesde: has(24) }), SUSPENDED_ADMINISTRATIVE).acao).toEqual({ tipo: "nada" });
  });

  it("A redacted organization with a live subscription cancels once at the provider without notice", () => {
    expect(decide(a(), REDACTED).acao).toEqual({ tipo: "cancelar_no_provedor" });
    expect(decide(a({ cancelaNoFim: true }), REDACTED).acao).toEqual({ tipo: "nada" });
    expect(decide(a({ temProvedor: false }), REDACTED).acao).toEqual({ tipo: "nada" });
  });
});
