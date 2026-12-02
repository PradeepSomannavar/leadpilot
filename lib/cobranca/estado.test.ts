import { describe, expect, it } from "vitest";

import type { Situacao } from "@/lib/cobranca/provedores/contrato";

import { aplicarLeitura, traduzirSituacao, type AssinaturaAtual } from "./estado";

const NOW = new Date("2026-10-10T12:00:00Z");
const DAY_BEFORE_YESTERDAY = new Date("2026-10-08T12:00:00Z");
const YESTERDAY = new Date("2026-10-09T12:00:00Z");
const TOMORROW = new Date("2026-10-11T12:00:00Z");
const MONTH_THAT_COMES = new Date("2026-11-10T12:00:00Z");

function status(p: Partial<Situacao> = {}): Situacao {
  return {
    assinaturaRef: null, existe: false, assinaturasVivas: 0, cancelada: false, cancelaNoFim: false,
    emAtraso: false, vencidaDesde: null, proximoVencimento: null, jaPagou: false,
    emTesteNoProvedorAte: null, pagamentoSemAssinaturaViva: false, linkDePagamento: null,
    statusBruto: "teste", precoCents: null, ...p,
    };
}

function current(p: Partial<AssinaturaAtual> = {}): AssinaturaAtual {
  return {
    estado: "trial", planoId: "plano-a", planoAgendadoId: null, trialAte: TOMORROW, vencidaDesde: null,
    proximoVencimento: null, provedorAssinaturaId: null, ...p,
  };
}

describe("traduzirSituacao — §3.2 table in order", () => {
  it.each([
    ["cancelada sem cancelar no fim", status({ cancelada: true, jaPagou: true }), TOMORROW, "cancelada"],
    ["cancelada com cancelaNoFim cai nas linhas seguintes (já pagou → cancelada)", status({ cancelada: true, cancelaNoFim: true, jaPagou: true }), TOMORROW, "cancelada"],
    ["existe e em atraso", status({ existe: true, emAtraso: true, assinaturasVivas: 1 }), YESTERDAY, "em_atraso"],
    ["existe e em dia", status({ existe: true, assinaturasVivas: 1 }), YESTERDAY, "ativa"],
    ["existe e em dia, com cancelamento no fim do período", status({ existe: true, cancelaNoFim: true, assinaturasVivas: 1 }), YESTERDAY, "ativa"],
    ["não existe e já pagou (cancelou, ou reassinou sem o 1º pagamento)", status({ jaPagou: true, assinaturasVivas: 1 }), TOMORROW, "cancelada"],
    ["em teste no provedor, mesmo com o teste local vencido", status({ emTesteNoProvedorAte: TOMORROW, assinaturasVivas: 1 }), YESTERDAY, "trial"],
    ["teste no provedor já vencido e sem pagamento: vale o teste local", status({ emTesteNoProvedorAte: YESTERDAY }), TOMORROW, "trial"],
    ["nunca pagou, dentro do teste local", status(), TOMORROW, "trial"],
    ["nunca pagou, teste local vencido", status(), YESTERDAY, "em_atraso"],
    ["nunca pagou, sem data de teste (falha fechada)", status(), null, "em_atraso"],
    ["⭐ clicou em Assinar e não pagou (incomplete) não reativa", status({ assinaturasVivas: 1 }), YESTERDAY, "em_atraso"],
  ] as const)("%s", (_, s, trialUntil, expected) => {
    expect(traduzirSituacao(s, trialUntil, NOW)).toBe(expected);
  });
});

describe("aplicarLeitura — debt is monotonic", () => {
  it("First overdue state at Stripe starts debt when observed", () => {
    const r = aplicarLeitura(current({ estado: "ativa" }), status({ existe: true, emAtraso: true, assinaturasVivas: 1 }), NOW);
    expect(r.estado).toBe("em_atraso");
    expect(r.vencidaDesde).toEqual(NOW);
    expect(r.mudouEstado).toBe(true);
  });

  it("Asaas knows the date, so the provider date wins", () => {
    const r = aplicarLeitura(current({ estado: "ativa" }), status({ existe: true, emAtraso: true, vencidaDesde: YESTERDAY }), NOW);
    expect(r.vencidaDesde).toEqual(YESTERDAY);
  });

  it("⭐ Rereading without a date does not push debt forward", () => {
    const r = aplicarLeitura(current({ estado: "em_atraso", vencidaDesde: YESTERDAY }), status({ existe: true, emAtraso: true }), NOW);
    expect(r.vencidaDesde).toEqual(YESTERDAY);
    expect(r.mudouEstado).toBe(false);
  });

  it("Moves backward when the provider reports an earlier date", () => {
    const r = aplicarLeitura(
      current({ estado: "em_atraso", vencidaDesde: YESTERDAY }),
      status({ existe: true, emAtraso: true, vencidaDesde: DAY_BEFORE_YESTERDAY }),
      NOW,
    );
    expect(r.vencidaDesde).toEqual(DAY_BEFORE_YESTERDAY);
  });

  it("An expired unpaid trial starts debt at trial end", () => {
    const r = aplicarLeitura(current({ trialAte: YESTERDAY }), status(), NOW);
    expect(r.estado).toBe("em_atraso");
    expect(r.vencidaDesde).toEqual(YESTERDAY);
  });

  it("⭐ Canceling and resubscribing does not clear vencida_desde", () => {
    let a = current({ estado: "em_atraso", vencidaDesde: YESTERDAY });
    const readings = [
      status({ cancelada: true, jaPagou: true }),
      status({ jaPagou: true, assinaturasVivas: 1 }),
      status({ existe: true, emAtraso: true, jaPagou: true, assinaturasVivas: 1 }),
    ];
    const states: string[] = [];
    for (const s of readings) {
      const r = aplicarLeitura(a, s, NOW);
      states.push(r.estado);
      expect(r.vencidaDesde).toEqual(YESTERDAY);
      a = { ...a, estado: r.estado, vencidaDesde: r.vencidaDesde };
    }
    expect(states).toEqual(["cancelada", "cancelada", "em_atraso"]);
  });

  it("Payment restores active state and clears debt and dunning notice", () => {
    const r = aplicarLeitura(current({ estado: "em_atraso", vencidaDesde: YESTERDAY }), status({ existe: true, assinaturasVivas: 1 }), NOW);
    expect(r.estado).toBe("ativa");
    expect(r.vencidaDesde).toBeNull();
    expect(r.zerarAviso).toBe(true);
  });

  it("Control: without a transition, notice remains — active → active, trial → trial", () => {
    expect(aplicarLeitura(current({ estado: "ativa" }), status({ existe: true, assinaturasVivas: 1 }), NOW).zerarAviso).toBe(false);
    expect(aplicarLeitura(current({ estado: "trial" }), status(), NOW).zerarAviso).toBe(false);
  });
});

describe("aplicarLeitura — paid period and scheduled plan", () => {
  it("⭐ Reading without next due date does not erase the paid period", () => {
    const r = aplicarLeitura(current({ estado: "ativa", proximoVencimento: MONTH_THAT_COMES }), status({ existe: true, assinaturasVivas: 1 }), NOW);
    expect(r.proximoVencimento).toEqual(MONTH_THAT_COMES);
  });

  it("The scheduled plan takes effect at the paid rollover", () => {
    const r = aplicarLeitura(
      current({ estado: "ativa", planoAgendadoId: "plano-b", proximoVencimento: TOMORROW }),
      status({ existe: true, assinaturasVivas: 1, proximoVencimento: MONTH_THAT_COMES }),
      NOW,
    );
    expect(r.planoId).toBe("plano-b");
    expect(r.planoAgendadoId).toBeNull();
    expect(r.planoAplicado).toBe(true);
    expect(r.descartarAgendado).toBe(false);
  });

  it("⭐ Resubscribing after cancellation discards the schedule because checkout charged the current plan", () => {
    const r = aplicarLeitura(
      current({ estado: "cancelada", planoAgendadoId: "plano-b", proximoVencimento: TOMORROW }),
      status({ existe: true, assinaturasVivas: 1, proximoVencimento: MONTH_THAT_COMES }),
      NOW,
    );
    expect(r.estado).toBe("ativa");
    expect(r.planoId).toBe("plano-a");
    expect(r.planoAgendadoId).toBeNull();
    expect(r.planoAplicado).toBe(false);
    expect(r.descartarAgendado).toBe(true);
  });

  it("⭐ Canceling the subscription carrying the schedule discards it immediately", () => {
    const r = aplicarLeitura(
      current({ estado: "ativa", planoAgendadoId: "plano-b", proximoVencimento: TOMORROW }),
      status({ cancelada: true, jaPagou: true }),
      NOW,
    );
    expect(r.estado).toBe("cancelada");
    expect(r.planoId).toBe("plano-a");
    expect(r.planoAgendadoId).toBeNull();
    expect(r.planoAplicado).toBe(false);
    expect(r.descartarAgendado).toBe(true);
  });

  it("⭐ Resubscription becoming overdue before the first current reading never applies the old schedule upon payment", () => {
    const row = current({ estado: "cancelada", planoAgendadoId: "plano-b", proximoVencimento: TOMORROW });
    const inDelay = aplicarLeitura(
      row,
      status({ existe: true, emAtraso: true, assinaturasVivas: 1, proximoVencimento: MONTH_THAT_COMES }),
      NOW,
    );
    expect(inDelay.estado).toBe("em_atraso");
    expect(inDelay.descartarAgendado).toBe(true);
    const paid = aplicarLeitura(
      { ...row, estado: inDelay.estado, planoAgendadoId: inDelay.planoAgendadoId, proximoVencimento: inDelay.proximoVencimento },
      status({ existe: true, assinaturasVivas: 1, proximoVencimento: MONTH_THAT_COMES }),
      NOW,
    );
    expect(paid.planoId).toBe("plano-a");
    expect(paid.planoAplicado).toBe(false);
  });

  it("Control: in the same period without another payment, the schedule waits", () => {
    const r = aplicarLeitura(
      current({ estado: "ativa", planoAgendadoId: "plano-b", proximoVencimento: TOMORROW }),
      status({ existe: true, assinaturasVivas: 1, proximoVencimento: TOMORROW }),
      NOW,
    );
    expect(r.planoId).toBe("plano-a");
    expect(r.planoAgendadoId).toBe("plano-b");
    expect(r.planoAplicado).toBe(false);
    expect(r.descartarAgendado).toBe(false);
  });

  it("An advanced but overdue period waits because Stripe opens it before charging", () => {
    const r = aplicarLeitura(
      current({ estado: "ativa", planoAgendadoId: "plano-b", proximoVencimento: TOMORROW }),
      status({ existe: true, emAtraso: true, assinaturasVivas: 1, proximoVencimento: MONTH_THAT_COMES }),
      NOW,
    );
    expect(r.planoId).toBe("plano-a");
    expect(r.proximoVencimento).toEqual(MONTH_THAT_COMES);
  });

  it("⭐ Paying that overdue period applies the schedule even without advancing the period again", () => {
    const r = aplicarLeitura(
      current({ estado: "em_atraso", planoAgendadoId: "plano-b", proximoVencimento: MONTH_THAT_COMES, vencidaDesde: YESTERDAY }),
      status({ existe: true, assinaturasVivas: 1, proximoVencimento: MONTH_THAT_COMES }),
      NOW,
    );
    expect(r.estado).toBe("ativa");
    expect(r.planoId).toBe("plano-b");
    expect(r.planoAplicado).toBe(true);
  });
});

describe("aplicarLeitura — remaining row fields", () => {
  it("Live subscriptions, rereading, end cancellation and primary reference", () => {
    const r = aplicarLeitura(
      current({ estado: "ativa", provedorAssinaturaId: "sub_velha" }),
      status({ existe: true, assinaturasVivas: 2, cancelaNoFim: true, assinaturaRef: "sub_nova" }),
      NOW,
    );
    expect(r.assinaturasVivas).toBe(2);
    expect(r.relidaEm).toEqual(NOW);
    expect(r.cancelaNoFim).toBe(true);
    expect(r.provedorAssinaturaId).toBe("sub_nova");
    expect(aplicarLeitura(current({ provedorAssinaturaId: "sub_velha" }), status(), NOW).provedorAssinaturaId).toBe("sub_velha");
  });

  it("Payment on a canceled subscription becomes ultimo_erro; clean reading clears it", () => {
    expect(aplicarLeitura(current(), status({ jaPagou: true, pagamentoSemAssinaturaViva: true }), NOW).ultimoErro).toBe(
      "pagamento_de_assinatura_cancelada",
    );
    expect(aplicarLeitura(current(), status(), NOW).ultimoErro).toBeNull();
  });

  it("Completed checkout with a live subscription clears its link; without one, retains it", () => {
    expect(aplicarLeitura(current(), status({ assinaturasVivas: 1 }), NOW).limparCheckout).toBe(true);
    expect(aplicarLeitura(current(), status(), NOW).limparCheckout).toBe(false);
  });
});
