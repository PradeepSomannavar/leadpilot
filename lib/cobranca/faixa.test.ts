import { describe, expect, it } from "vitest";

import { diasDeTesteRestantes, faixaDaCobranca, fraseDaFaixa } from "./faixa";

const NOW = new Date("2026-10-01T12:00:00Z");
const inLocal = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000).toISOString();

describe("Remaining trial days", () => {
  it.each([
    ["sem assinatura (isenta)", null],
    ["fora do teste", { estado: "ativa", trial_ate: inLocal(48) }],
    ["teste sem data", { estado: "trial", trial_ate: null }],
    ["teste já acabado", { estado: "trial", trial_ate: inLocal(-1) }],
    ["mais de 7 dias", { estado: "trial", trial_ate: inLocal(7 * 24 + 1) }],
  ])("%s → no banner", (_case, subscription) => {
    expect(diasDeTesteRestantes(subscription, NOW)).toBeNull();
  });

  it.each([
    [2, 1],
    [24, 1],
    [25, 2],
    [5 * 24, 5],
    [7 * 24, 7],
  ])("%i remaining hours → %i day(s)", (hoursLocal, days) => {
    expect(diasDeTesteRestantes({ estado: "trial", trial_ate: inLocal(hoursLocal) }, NOW)).toBe(days);
  });
});

describe("Banner wording", () => {
  it("1 day uses next-24-hours wording, not plural or day(s); ceil may mean only 2 hours away", () => {
    expect(fraseDaFaixa(1)).toBe("Your free trial ends in the next 24 hours.");
    expect(fraseDaFaixa(5).replace("{n}", "5")).toBe("Your free trial ends in 5 days.");
  });
});

describe("Billing banner (PR 3a)", () => {
  const row = (p: Record<string, unknown>) => ({
    estado: "ativa", trial_ate: null, vencida_desde: null, cancela_no_fim: false, proximo_vencimento: null, link_de_pagamento: null,
    provedor: "stripe", ...p,
  });

  it("⭐ Overdue: the banner leads to the payment link", () => {
    expect(faixaDaCobranca(row({ estado: "em_atraso", vencida_desde: inLocal(-48), link_de_pagamento: "https://invoice.stripe.com/i/x" }), NOW)).toEqual({
      tipo: "atraso", desde: inLocal(-48), link: "https://invoice.stripe.com/i/x",
    });
  });

  it("Scheduled cancellation: states validity end", () => {
    expect(faixaDaCobranca(row({ cancela_no_fim: true, proximo_vencimento: inLocal(240) }), NOW)).toEqual({ tipo: "cancelamento", ate: inLocal(240) });
  });

  it("Canceled without a paid period: subscribe again", () => {
    expect(faixaDaCobranca(row({ estado: "cancelada", proximo_vencimento: inLocal(-1) }), NOW)).toEqual({ tipo: "cancelada" });
  });

  it("⭐ An expired free trial WITHOUT a subscription is identified honestly and leads to subscribing", () => {
    expect(faixaDaCobranca(row({ estado: "em_atraso", vencida_desde: inLocal(-24), provedor: null }), NOW)).toEqual({ tipo: "teste_acabou", desde: inLocal(-24) });
  });

  it("⭐ Nonadministrators see only overdue state without a link, to notify an administrator", () => {
    expect(faixaDaCobranca(row({ estado: "em_atraso", vencida_desde: inLocal(-48), link_de_pagamento: "https://x" }), NOW, false)).toEqual({ tipo: "avise_o_admin" });
    expect(faixaDaCobranca(row({ estado: "trial", trial_ate: inLocal(48) }), NOW, false)).toBeNull();
  });

  it("Ending trials follow PR 2; current, exempt or distant trials show no banner", () => {
    expect(faixaDaCobranca(row({ estado: "trial", trial_ate: inLocal(48) }), NOW)).toEqual({ tipo: "teste", dias: 2 });
    expect(faixaDaCobranca(row({}), NOW)).toBeNull();
    expect(faixaDaCobranca(null, NOW)).toBeNull();
  });
});
