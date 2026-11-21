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
  it("lê ponto como decimal quando o grupo final não é de milhar", () => {
    // O defeito que originou este arquivo: "249.90" virava 2499000 centavos
    // (R$ 24.990,00) porque todo ponto era descartado como separador de milhar.
    expect(parseReaisToCents("249.90")).toBe(24990);
    expect(parseReaisToCents("1234.5")).toBe(123450);
    expect(parseReaisToCents("0.99")).toBe(99);
  });

  it("lê vírgula como decimal (pt-BR)", () => {
    expect(parseReaisToCents("249,90")).toBe(24990);
    expect(parseReaisToCents("1.234,56")).toBe(123456);
    expect(parseReaisToCents("1.234.567,89")).toBe(123456789);
  });

  it("trata ponto seguido de 3 dígitos como milhar", () => {
    expect(parseReaisToCents("1.234")).toBe(123400);
    expect(parseReaisToCents("1.234.567")).toBe(123456700);
  });

  it("aceita o formato en quando o último separador é o ponto", () => {
    expect(parseReaisToCents("1,234.56")).toBe(123456);
  });

  it("lê número simples", () => {
    expect(parseReaisToCents("250")).toBe(25000);
    expect(parseReaisToCents(" 250 ")).toBe(25000);
  });

  it("devolve null para o que não é valor", () => {
    expect(parseReaisToCents("")).toBeNull();
    expect(parseReaisToCents("abc")).toBeNull();
    expect(parseReaisToCents("R$ 10")).toBeNull();
    expect(parseReaisToCents("-5")).toBeNull();
  });
});

describe("parseReaisToCents — o separador vem da MOEDA da organização (#3331)", () => {
  it("⭐ dólar: '1,300' são mil e trezentos, não um e trinta", () => {
    expect(parseReaisToCents("1,300", "USD")).toBe(130000);
  });

  it("dólar: '1,234.56' são mil duzentos e trinta e quatro e cinquenta e seis", () => {
    expect(parseReaisToCents("1,234.56", "USD")).toBe(123456);
  });

  it("real: '1.300' continua mil e trezentos (nada muda para quem já usa)", () => {
    expect(parseReaisToCents("1.300", "BRL")).toBe(130000);
  });

  it("real: '1.234,56' continua mil duzentos e trinta e quatro e cinquenta e seis", () => {
    expect(parseReaisToCents("1.234,56", "BRL")).toBe(123456);
  });

  it("⭐ a mesma string muda de leitura conforme a moeda", () => {
    expect(parseReaisToCents("1.300", "BRL")).toBe(130000);
    expect(parseReaisToCents("1.300", "USD")).toBe(130);
    expect(parseReaisToCents("1,300", "USD")).toBe(130000);
  });

  it("euro (pt-PT): o ponto também é milhar, e a vírgula é decimal", () => {
    expect(parseReaisToCents("1.300", "EUR")).toBe(130000);
    expect(parseReaisToCents("1,300", "EUR")).toBe(130);
  });

  it("⭐ ambiguidade declarada: '1,30' em dólar é decimal (e o eco mostra isso)", () => {
    expect(parseReaisToCents("1,30", "USD")).toBe(130);
    // No real nada muda: três casas depois da vírgula não existem em real, e a
    // vírgula é o decimal da moeda — "1,300" segue sendo um e trinta.
    expect(parseReaisToCents("1,30", "BRL")).toBe(130);
    expect(parseReaisToCents("1,300", "BRL")).toBe(130);
  });

  it("sem moeda, a régua é a de sempre (o padrão é o real)", () => {
    expect(parseReaisToCents("1.234")).toBe(123400);
    expect(parseReaisToCents("249,90")).toBe(24990);
    expect(parseReaisToCents("1,234.56")).toBe(123456);
    expect(MOEDA_PADRAO).toBe("BRL");
  });

  it("sinal repetido é sempre milhar, em qualquer moeda", () => {
    expect(parseReaisToCents("1.234.567", "USD")).toBe(123456700);
    expect(parseReaisToCents("1,234,567", "USD")).toBe(123456700);
    expect(parseReaisToCents("1.234.567", "BRL")).toBe(123456700);
    expect(parseReaisToCents("1,234,567", "BRL")).toBe(123456700);
  });

  it("moeda que o Intl recusa cai na régua do padrão, sem lançar", () => {
    expect(() => parseReaisToCents("1.300", "BR")).not.toThrow();
    expect(parseReaisToCents("1.300", "BR")).toBe(130000);
    expect(parseReaisToCents("1.300", "")).toBe(130000);
  });
});

describe("formatCentsBRL", () => {
  it("mostra em reais o que está guardado em centavos", () => {
    expect(formatCentsBRL(24990).replace(/ /g, " ")).toBe("R$ 249,90");
    expect(formatCentsBRL(0).replace(/ /g, " ")).toBe("R$ 0,00");
  });
});

/** Os espaços que o `Intl` emite são NBSP (U+00A0) ou narrow NBSP (U+202F). */
const semNbsp = (s: string) => s.replace(/[\u00A0\u202F]/g, " ");

describe("formatCents", () => {
  it("formata cada moeda na convenção de quem a usa", () => {
    expect(semNbsp(formatCents(24990, "BRL"))).toBe("R$ 249,90");
    expect(semNbsp(formatCents(24990, "MXN"))).toBe("$249.90");
    expect(semNbsp(formatCents(24990, "USD"))).toBe("$249.90");
    expect(semNbsp(formatCents(24990, "AOA"))).toBe("249,90 Kz");
    expect(semNbsp(formatCents(24990, "EUR"))).toBe("249,90 €");
    expect(semNbsp(formatCents(149700, "EUR"))).toBe("1497,00 €");
  });

  it("toda moeda servida sai formatada, nenhuma cai no ramo de degradação", () => {
    for (const moeda of MOEDAS_SERVIDAS) {
      expect(semNbsp(formatCents(24990, moeda))).not.toBe(`${moeda} 249.90`);
    }
  });

  it("respeita as unidades menores da moeda, que nem sempre são 2", () => {
    expect(semNbsp(formatCents(25000, "JPY"))).toBe("￥25,000");
    expect(semNbsp(formatCents(25000, "CLP"))).toBe("$25.000");
    expect(semNbsp(formatCents(25000, "BRL"))).toBe("R$ 250,00");
  });


  it("não lança para moeda ruim — mostra o número em vez de derrubar a tela", () => {
    expect(() => formatCents(24990, "")).not.toThrow();
    expect(() => formatCents(24990, "BR")).not.toThrow();
    expect(() => formatCents(24990, undefined as unknown as string)).not.toThrow();
    expect(() => formatCents(24990, null as unknown as string)).not.toThrow();

    // O fallback precisa continuar informativo — o número certo, não "—" nem "".
    expect(formatCents(24990, "")).toContain("249");
  });
});
describe("MOEDAS_SERVIDAS — a lista que a tela oferece", () => {
  it("serve o kwanza, e continua servindo as três de antes", () => {
    expect(MOEDAS_SERVIDAS).toContain("AOA");
    expect(MOEDAS_SERVIDAS).toContain("BRL");
    expect(MOEDAS_SERVIDAS).toContain("MXN");
    expect(MOEDAS_SERVIDAS).toContain("USD");
  });

  it("serve o euro, com o símbolo que o seletor mostra", () => {
    expect(MOEDAS_SERVIDAS).toContain("EUR");
    expect(simboloDaMoeda("EUR")).toBe("€");
  });

  it("e o padrão de quem não escolheu segue sendo o real", () => {
    expect(MOEDA_PADRAO).toBe("BRL");
  });
});

describe("formatValorDoNegocio — a régua do negócio é ×100 em qualquer moeda", () => {
  const semNbsp = (t: string) => t.replace(/[\u00a0\u202f]/g, " ");

  it("⭐ guarani: 12.500.000 no negócio é ₲125.000, não cem vezes mais", () => {
    expect(semNbsp(formatValorDoNegocio(12_500_000, "PYG"))).toBe("Gs. 125.000");
    expect(semNbsp(formatValorDoNegocio(25_000_000, "PYG"))).toBe("Gs. 250.000");
  });

  it("em moeda de duas casas coincide com formatCents", () => {
    expect(semNbsp(formatValorDoNegocio(24990, "BRL"))).toBe(semNbsp(formatCents(24990, "BRL")));
  });

  it("sem centavos é o formato do card: real continua como sempre foi", () => {
    expect(semNbsp(formatValorDoNegocio(125_000, "BRL", { semCentavos: true }))).toBe("R$ 1.250");
    expect(semNbsp(formatValorDoNegocio(12_500_000, "PYG", { semCentavos: true }))).toBe("Gs. 125.000");
  });
});

describe("somaPorMoeda — cada moeda no seu balde (#1531)", () => {
  type Item = { cents: number | null; moeda: string };
  const somar = (itens: Item[]) =>
    somaPorMoeda(
      itens,
      (i) => i.cents,
      (i) => i.moeda,
    );

  it("soma dentro da moeda e nunca entre moedas", () => {
    const soma = somar([
      { cents: 100, moeda: "BRL" },
      { cents: 200, moeda: "EUR" },
      { cents: 300, moeda: "BRL" },
    ]);
    expect([...soma]).toEqual([
      ["BRL", 400],
      ["EUR", 200],
    ]);
  });

  it("sem valor não entra nem cria a moeda; zero cria", () => {
    const soma = somar([
      { cents: null, moeda: "USD" },
      { cents: 0, moeda: "BRL" },
    ]);
    expect(soma.has("USD")).toBe(false);
    expect(soma.get("BRL")).toBe(0);
  });
});

describe("formatSomaPorMoeda", () => {
  it("com uma moeda só é exatamente o formatador", () => {
    const soma = new Map([["BRL", 24990]]);
    expect(formatSomaPorMoeda(soma, formatValorDoNegocio)).toBe(formatValorDoNegocio(24990, "BRL"));
  });

  it("a régua é de quem chama: o mesmo guarani sai certo ou 100× conforme o formatador", () => {
    const soma = new Map([["PYG", 12_500_000]]);
    expect(semNbsp(formatSomaPorMoeda(soma, formatValorDoNegocio))).toBe("Gs. 125.000");
    expect(semNbsp(formatSomaPorMoeda(soma, formatCents))).toBe("Gs. 12.500.000");
  });

  it("ordem: `primeira` e depois as demais em ordem alfabética", () => {
    const soma = new Map([
      ["USD", 10000],
      ["EUR", 10000],
      ["BRL", 10000],
    ]);
    expect(semNbsp(formatSomaPorMoeda(soma, formatCents, { primeira: "USD" }))).toBe(
      "$100.00 + R$ 100,00 + 100,00 €",
    );
    // `primeira` fora da soma é ignorada — não inventa uma parcela zerada.
    expect(semNbsp(formatSomaPorMoeda(soma, formatCents, { primeira: "MXN" }))).toBe(
      "R$ 100,00 + 100,00 € + $100.00",
    );
  });

  it("⭐ símbolo repetido leva o código; símbolo único não", () => {
    const pesoEDolar = new Map([
      ["MXN", 150000],
      ["USD", 10000],
    ]);
    expect(semNbsp(formatSomaPorMoeda(pesoEDolar, formatCents))).toBe(
      "$1,500.00 MXN + $100.00 USD",
    );

    const realEEuro = new Map([
      ["BRL", 10000],
      ["EUR", 10000],
    ]);
    expect(semNbsp(formatSomaPorMoeda(realEEuro, formatCents))).toBe("R$ 100,00 + 100,00 €");
  });

  it("soma vazia é texto vazio", () => {
    expect(formatSomaPorMoeda(new Map(), formatCents)).toBe("");
  });
});
