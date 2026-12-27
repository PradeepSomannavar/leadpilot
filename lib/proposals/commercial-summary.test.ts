// lib/proposals/commercial-summary.test.ts
import { describe, expect, it } from "vitest";

import { generateCommercialSummary } from "./commercial-summary";

const BASE = {
  tituloProjeto: "Site catálogo de imóveis",
  totalCents: 500000,
  moeda: "BRL",
  prazoDiasUteis: 20,
  pagamento: "50_50",
  validUntil: "2026-12-31",
  pricingStatus: "manual" as const,
};

describe("gerarResumoComercial", () => {
  it("monta projeto + investimento + prazo + pagamento + validade", () => {
    const summary = generateCommercialSummary(BASE);
    expect(summary).toContain("Site catálogo de imóveis");
    expect(summary).toContain("20 business days");
    expect(summary).toContain("50_50");
    expect(summary).toContain("31/12/2026");
  });

  it("preçthe 'the definir' when pricingStatus é missing — NEVER R$ 0,00 (spec-mãand §5.1)", () => {
    const summary = generateCommercialSummary({ ...BASE, pricingStatus: "missing", totalCents: 0 });
    expect(summary).toContain("To be defined");
    expect(summary).not.toContain("R$ 0,00");
  });

  it("prazo ausente nãthe aparece how '0 days úteis'", () => {
    const summary = generateCommercialSummary({ ...BASE, prazoDiasUteis: null });
    expect(summary).not.toContain("0 business days");
    expect(summary).toContain("Prazo: a combinar");
  });

  it("pagamento ausente mostra placeholder, nãthe string vazia solta", () => {
    const summary = generateCommercialSummary({ ...BASE, pagamento: null });
    expect(summary).toContain("Pagamento: a combinar");
  });

  it("validade ausente mostra placeholder", () => {
    const summary = generateCommercialSummary({ ...BASE, validUntil: null });
    expect(summary).toContain("Validade: a combinar");
  });
});
