import { describe, expect, it } from "vitest";

import { decidePromise, extractPromises } from "@/lib/agent-engine/guardrails/promise/engine";

const prices = (text: string) => extractPromises(text).filter((p) => p.kind === "price").map((p) => p.value);

describe("the lock recognizes the price in euros", () => {
  it("symbol after, symbol before and in full", () => {
    expect(prices("O Vitrine custa 49 € por mês.")).toEqual([4900]);
    expect(prices("Fica por €49.")).toEqual([4900]);
    expect(prices("São 0,50 € por encomenda acima das incluídas.")).toEqual([50]);
    expect(prices("Custa 199 euros.")).toEqual([19900]);
  });

  it("reads the thousand through entire space, including the fine space of Intl", () => {
    expect(prices("A configuração anual sai 1 497,00 €.")).toEqual([149700]);
    expect(prices("A configuração anual sai 1 497,00 €.")).toEqual([149700]);
    expect(prices("Total de € 2 150.")).toEqual([215000]);
  });

  it("does not start or stop in the middle of a number: what does not read in full, does not read", () => {

    expect(prices("Custa 49.90 €.")).toEqual([]);


    expect(prices("Fica €49.90.")).toEqual([]);
    expect(prices("Fica €1,234.56 no ano.")).toEqual([]);
    expect(prices("Fica €49 90.")).toEqual([]);
  });

  it("vetoes below the minimum and responds in the currency the message used", () => {
    const decision = decidePromise({ candidate: "Faço por 1 € para ti.", table: { minPriceCents: 3900 } });
    expect(decision.allow).toBe(false);
    expect(decision.reason).toContain("1,00 €");
    expect(decision.reason).toContain("39,00 €");
    expect(decision.reason).not.toContain("R$");
  });

  it("and does not veto the legitimate price with thousands per space", () => {
    expect(decidePromise({ candidate: "Sai 1 497,00 € no ano.", table: { minPriceCents: 100000 } }).allow).toBe(true);
  });
});

describe("the real remains as it was", () => {
  it("R$, reais and the false positive that the lock already avoided", () => {
    expect(prices("Sai por R$ 1.497,00.")).toEqual([149700]);
    expect(prices("São 500 reais.")).toEqual([50000]);
    expect(prices("Temos 500 clientes.")).toEqual([]);
    const decision = decidePromise({ candidate: "Vendo por R$ 1.", table: { minPriceCents: 3900 } });
    expect(decision.reason).toContain("R$ 1,00");
  });
});
