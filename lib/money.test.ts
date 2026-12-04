import { describe, it, expect } from "vitest";

import {
  parseReaisToCents,
  formatCentsBRL,
  formatCents,
  MOEDAS_SERVIDAS,
  MOEDA_PADRAO,
  simboloDaMoeda,
  formatValorDoNegocio,
  somaPorMoeda,
  formatSomaPorMoeda,
} from "./money";

describe("parseReaisToCents", () => {
  it("Reads dots as decimal unless the final group is thousands", () => {
    expect(parseReaisToCents("249.90")).toBe(24990);
    expect(parseReaisToCents("1234.5")).toBe(123450);
    expect(parseReaisToCents("0.99")).toBe(99);
  });

  it("Reads decimal commas for pt-BR", () => {
    expect(parseReaisToCents("249,90")).toBe(24990);
    expect(parseReaisToCents("1.234,56")).toBe(123456);
    expect(parseReaisToCents("1.234.567,89")).toBe(123456789);
  });

  it("Treats dots followed by 3 digits as thousands", () => {
    expect(parseReaisToCents("1.234")).toBe(123400);
    expect(parseReaisToCents("1.234.567")).toBe(123456700);
  });

  it("Accepts English format when the last separator is dot", () => {
    expect(parseReaisToCents("1,234.56")).toBe(123456);
  });

  it("Reads simple numbers", () => {
    expect(parseReaisToCents("250")).toBe(25000);
    expect(parseReaisToCents(" 250 ")).toBe(25000);
  });

  it("Returns null for nonvalues", () => {
    expect(parseReaisToCents("")).toBeNull();
    expect(parseReaisToCents("abc")).toBeNull();
    expect(parseReaisToCents("R$ 10")).toBeNull();
    expect(parseReaisToCents("-5")).toBeNull();
  });
});

describe("parseReaisToCents — separators follow organization CURRENCY (#3331)", () => {
  it("⭐ Dollars: 1,300 is one thousand three hundred, not one point three", () => {
    expect(parseReaisToCents("1,300", "USD")).toBe(130000);
  });

  it("Dollars: 1,234.56 means one thousand two hundred thirty-four and fifty-six cents", () => {
    expect(parseReaisToCents("1,234.56", "USD")).toBe(123456);
  });

  it("Reais: 1.300 still means one thousand three hundred without changes", () => {
    expect(parseReaisToCents("1.300", "BRL")).toBe(130000);
  });

  it("Reais: 1.234,56 still means one thousand two hundred thirty-four and fifty-six cents", () => {
    expect(parseReaisToCents("1.234,56", "BRL")).toBe(123456);
  });

  it("⭐ The same string is interpreted differently by currency", () => {
    expect(parseReaisToCents("1.300", "BRL")).toBe(130000);
    expect(parseReaisToCents("1.300", "USD")).toBe(130);
    expect(parseReaisToCents("1,300", "USD")).toBe(130000);
  });

  it("Euro pt-PT also uses dot thousands and decimal comma", () => {
    expect(parseReaisToCents("1.300", "EUR")).toBe(130000);
    expect(parseReaisToCents("1,300", "EUR")).toBe(130);
  });

  it("⭐ Declared ambiguity: 1,30 in dollars is decimal and the echo shows it", () => {
    expect(parseReaisToCents("1,30", "USD")).toBe(130);
    expect(parseReaisToCents("1,30", "BRL")).toBe(130);
    expect(parseReaisToCents("1,300", "BRL")).toBe(130);
  });

  it("Without currency, retains existing real-default rules", () => {
    expect(parseReaisToCents("1.234")).toBe(123400);
    expect(parseReaisToCents("249,90")).toBe(24990);
    expect(parseReaisToCents("1,234.56")).toBe(123456);
    expect(MOEDA_PADRAO).toBe("BRL");
  });

  it("Repeated separators always mean thousands in any currency", () => {
    expect(parseReaisToCents("1.234.567", "USD")).toBe(123456700);
    expect(parseReaisToCents("1,234,567", "USD")).toBe(123456700);
    expect(parseReaisToCents("1.234.567", "BRL")).toBe(123456700);
    expect(parseReaisToCents("1,234,567", "BRL")).toBe(123456700);
  });

  it("Intl-rejected currencies fall back to default rules without throwing", () => {
    expect(() => parseReaisToCents("1.300", "BR")).not.toThrow();
    expect(parseReaisToCents("1.300", "BR")).toBe(130000);
    expect(parseReaisToCents("1.300", "")).toBe(130000);
  });
});

describe("formatCentsBRL", () => {
  it("Displays stored cents in reais", () => {
    expect(formatCentsBRL(24990).replace(/ /g, " ")).toBe("R$ 249,90");
    expect(formatCentsBRL(0).replace(/ /g, " ")).toBe("R$ 0,00");
  });
});

const withoutNbsp = (s: string) => s.replace(/[\u00A0\u202F]/g, " ");

describe("formatCents", () => {
  it("Formats each currency using its users' convention", () => {
    expect(withoutNbsp(formatCents(24990, "BRL"))).toBe("R$ 249,90");
    expect(withoutNbsp(formatCents(24990, "MXN"))).toBe("$249.90");
    expect(withoutNbsp(formatCents(24990, "USD"))).toBe("$249.90");
    expect(withoutNbsp(formatCents(24990, "AOA"))).toBe("249,90 Kz");
    expect(withoutNbsp(formatCents(24990, "EUR"))).toBe("249,90 €");
    expect(withoutNbsp(formatCents(149700, "EUR"))).toBe("1497,00 €");
  });

  it("Every supported currency formats without degradation", () => {
    for (const currency of MOEDAS_SERVIDAS) {
      expect(withoutNbsp(formatCents(24990, currency))).not.toBe(`${currency} 249.90`);
    }
  });

  it("Respects currency minor units, not always 2", () => {
    expect(withoutNbsp(formatCents(25000, "JPY"))).toBe("￥25,000");
    expect(withoutNbsp(formatCents(25000, "CLP"))).toBe("$25.000");
    expect(withoutNbsp(formatCents(25000, "BRL"))).toBe("R$ 250,00");
  });


  it("Invalid currencies show the number without throwing or crashing the screen", () => {
    expect(() => formatCents(24990, "")).not.toThrow();
    expect(() => formatCents(24990, "BR")).not.toThrow();
    expect(() => formatCents(24990, undefined as unknown as string)).not.toThrow();
    expect(() => formatCents(24990, null as unknown as string)).not.toThrow();

    expect(formatCents(24990, "")).toContain("249");
  });
});
describe("MOEDAS_SERVIDAS — currencies offered by the screen", () => {
  it("Supports kwanza while preserving the previous three currencies", () => {
    expect(MOEDAS_SERVIDAS).toContain("AOA");
    expect(MOEDAS_SERVIDAS).toContain("BRL");
    expect(MOEDAS_SERVIDAS).toContain("MXN");
    expect(MOEDAS_SERVIDAS).toContain("USD");
  });

  it("Supports euro with the selector's symbol", () => {
    expect(MOEDAS_SERVIDAS).toContain("EUR");
    expect(simboloDaMoeda("EUR")).toBe("€");
  });

  it("Without a choice, default remains real", () => {
    expect(MOEDA_PADRAO).toBe("BRL");
  });
});

describe("Deal amount formatting uses ×100 in every currency", () => {
  const withoutNbspLocal = (t: string) => t.replace(/[\u00a0\u202f]/g, " ");

  it("⭐ Guarani: deal value 12.500.000 means ₲125.000, not a hundred times more", () => {
    expect(withoutNbspLocal(formatValorDoNegocio(12_500_000, "PYG"))).toBe("Gs. 125.000");
    expect(withoutNbspLocal(formatValorDoNegocio(25_000_000, "PYG"))).toBe("Gs. 250.000");
  });

  it("Two-decimal currencies match formatCents", () => {
    expect(withoutNbspLocal(formatValorDoNegocio(24990, "BRL"))).toBe(withoutNbspLocal(formatCents(24990, "BRL")));
  });

  it("Card format without cents keeps real formatting unchanged", () => {
    expect(withoutNbspLocal(formatValorDoNegocio(125_000, "BRL", { semCentavos: true }))).toBe("R$ 1.250");
    expect(withoutNbspLocal(formatValorDoNegocio(12_500_000, "PYG", { semCentavos: true }))).toBe("Gs. 125.000");
  });
});

describe("Sum by currency — separate buckets (#1531)", () => {
  type Item = { cents: number | null; moeda: string };
  const sum = (items: Item[]) =>
    somaPorMoeda(
      items,
      (i) => i.cents,
      (i) => i.moeda,
    );

  it("Sums within currencies, never across them", () => {
    const sumLocal = sum([
      { cents: 100, moeda: "BRL" },
      { cents: 200, moeda: "EUR" },
      { cents: 300, moeda: "BRL" },
    ]);
    expect([...sumLocal]).toEqual([
      ["BRL", 400],
      ["EUR", 200],
    ]);
  });

  it("Missing values do not create currency entries; zero does", () => {
    const sumLocal2 = sum([
      { cents: null, moeda: "USD" },
      { cents: 0, moeda: "BRL" },
    ]);
    expect(sumLocal2.has("USD")).toBe(false);
    expect(sumLocal2.get("BRL")).toBe(0);
  });
});

describe("Format sum by currency", () => {
  it("One currency matches the formatter exactly", () => {
    const sumLocal3 = new Map([["BRL", 24990]]);
    expect(formatSomaPorMoeda(sumLocal3, formatValorDoNegocio)).toBe(formatValorDoNegocio(24990, "BRL"));
  });

  it("Caller chooses formatting rules; the same guarani is correct or 100× depending on formatter", () => {
    const sumLocal4 = new Map([["PYG", 12_500_000]]);
    expect(withoutNbsp(formatSomaPorMoeda(sumLocal4, formatValorDoNegocio))).toBe("Gs. 125.000");
    expect(withoutNbsp(formatSomaPorMoeda(sumLocal4, formatCents))).toBe("Gs. 12.500.000");
  });

  it("Order: primeira first, then the others alphabetically", () => {
    const sumLocal5 = new Map([
      ["USD", 10000],
      ["EUR", 10000],
      ["BRL", 10000],
    ]);
    expect(withoutNbsp(formatSomaPorMoeda(sumLocal5, formatCents, { primeira: "USD" }))).toBe(
      "$100.00 + R$ 100,00 + 100,00 €",
    );
    expect(withoutNbsp(formatSomaPorMoeda(sumLocal5, formatCents, { primeira: "MXN" }))).toBe(
      "R$ 100,00 + 100,00 € + $100.00",
    );
  });

  it("⭐ Repeated symbols include the code; unique symbols do not", () => {
    const weightAndDollar = new Map([
      ["MXN", 150000],
      ["USD", 10000],
    ]);
    expect(withoutNbsp(formatSomaPorMoeda(weightAndDollar, formatCents))).toBe(
      "$1,500.00 MXN + $100.00 USD",
    );

    const brlAndEur = new Map([
      ["BRL", 10000],
      ["EUR", 10000],
    ]);
    expect(withoutNbsp(formatSomaPorMoeda(brlAndEur, formatCents))).toBe("R$ 100,00 + 100,00 €");
  });

  it("An empty sum is empty text", () => {
    expect(formatSomaPorMoeda(new Map(), formatCents)).toBe("");
  });
});
