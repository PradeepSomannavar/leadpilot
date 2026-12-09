// lib/proposals/prontidao-da-proposta.test.ts
import { describe, expect, it } from "vitest";

import { buildReadinessInput, type ProposalForReadiness } from "./prontidao-da-proposta";

const BASE: ProposalForReadiness = {
  contact_id: "contato-1",
  titulo: "Site catálogo",
  pricing_status: "manual",
  prazo_dias_uteis: 20,
  pagamento: "50_50",
  valid_until: "2026-12-31",
  briefing_json: { escopo: "catálogo de imóveis com filtros" },
};

describe("montarEntradaDeProntidao", () => {
  it("proposta completa stays pronta_para_envio", () => {
    const readiness = buildReadinessInput(BASE, true);
    expect(readiness.status).toBe("pronta_para_envio");
  });

  it("without contact stays incompleta, same with the resto preenchido", () => {
    const readiness = buildReadinessInput({ ...BASE, contact_id: null }, true);
    expect(readiness.status).toBe("incompleta");
    expect(readiness.checklist.cliente).toBe(false);
  });

  it("prazo zero NÃthe conta how prazo definido (Review Focus)", () => {
    const readiness = buildReadinessInput({ ...BASE, prazo_dias_uteis: 0 }, true);
    expect(readiness.checklist.prazo).toBe(false);
  });

  it("prazo negativo NÃthe conta how prazo definido", () => {
    const readiness = buildReadinessInput({ ...BASE, prazo_dias_uteis: -5 }, true);
    expect(readiness.checklist.prazo).toBe(false);
  });

  it("briefing_json null nãthe lançthe and conta how escopo ausente (Review Focus)", () => {
    expect(() => buildReadinessInput({ ...BASE, briefing_json: null }, true)).not.toThrow();
    const readiness = buildReadinessInput({ ...BASE, briefing_json: null }, true);
    expect(readiness.checklist.escopo).toBe(false);
  });

  it("briefing_json objeto vazio nãthe lançthe and conta how escopo ausente", () => {
    expect(() => buildReadinessInput({ ...BASE, briefing_json: {} }, true)).not.toThrow();
    const readiness = buildReadinessInput({ ...BASE, briefing_json: {} }, true);
    expect(readiness.checklist.escopo).toBe(false);
  });

  it("pricing_status missing conta how preçthe nãthe definido", () => {
    const readiness = buildReadinessInput({ ...BASE, pricing_status: "missing" }, true);
    expect(readiness.checklist.investimento).toBe(false);
  });

  it("without itens with preçthe conta how conteúof the incompleto", () => {
    const readiness = buildReadinessInput(BASE, false);
    expect(readiness.checklist.conteudo).toBe(false);
  });
});
