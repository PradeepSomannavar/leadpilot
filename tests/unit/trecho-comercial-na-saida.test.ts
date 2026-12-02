import { describe, expect, it } from "vitest";

import { contemAssuntoComercialNaSaida, trechoComercialNaSaida } from "@/lib/escalacao/assunto-comercial";

describe("trechoComercialNaSaida", () => {
  it.each([
    ["Pode ficar tranquilo, é sem custo nenhum", "custo"],
    ["Sai por R$ 99 no plano", "r$ 99"],
    ["Dá para pagar em 3x no cartão", "pagar"],
    ["Parcelamos em 3x", "parcelamos"],
    ["Tudo grátis no primeiro mês", "gratis"],
  ])("%s → %s", (text, excerpt) => {
    expect(trechoComercialNaSaida(text)).toBe(excerpt);
  });

  it("text without commercial subject → null", () => {
    expect(trechoComercialNaSaida("Bom dia! Conseguiu ver o diagnóstico do seu site?")).toBeNull();
  });

  it("never exceed 40 characters", () => {
    expect((trechoComercialNaSaida("r$ " + "9".repeat(80)) ?? "").length).toBeLessThanOrEqual(40);
  });

  it("agree with containSubjectComercialNaSaida", () => {
    for (const t of ["sem custo", "oi tudo bem", "valor", "15.10 às 14.30"]) {
      expect(trechoComercialNaSaida(t) !== null).toBe(contemAssuntoComercialNaSaida(t));
    }
  });
});
