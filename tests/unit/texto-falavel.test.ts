import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  porExtenso,
  textoFalavel,
  textoParaFalar,
  TETO_DE_CARACTERES_FALADOS,
} from "@/lib/ai/voz/texto-falavel";

describe("porExtenso", () => {
  it.each([
    [0, "zero"],
    [1, "one"],
    [9, "nine"],
    [10, "ten"],
    [15, "fifteen"],
    [19, "nineteen"],
    [20, "twenty"],
    [21, "twenty-one"],
    [30, "thirty"],
    [99, "ninety-nine"],
    [100, "one hundred"],
    [101, "one hundred one"],
    [120, "one hundred twenty"],
    [200, "two hundred"],
    [215, "two hundred fifteen"],
    [999, "nine hundred ninety-nine"],
    [1000, "one thousand"],
    [1001, "one thousand one"],
    [1100, "one thousand one hundred"],
    [1200, "one thousand two hundred"],
    [1234, "one thousand two hundred thirty-four"],
    [2000, "two thousand"],
    [21000, "twenty-one thousand"],
    [100000, "one hundred thousand"],
    [999999, "nine hundred ninety-nine thousand nine hundred ninety-nine"],
    [1000000, "one million"],
    [2000000, "two million"],
  ])("%i → %s", (n, esperado) => {
    expect(porExtenso(n)).toBe(esperado);
  });
});

describe("textoFalavel — moeda", () => {
  it("valor redondo em reais, sem centavos ditos", () => {
    expect(textoFalavel("It costs R$100 upfront.")).toBe("It costs one hundred Brazilian reals upfront.");
  });

  it("um real, no singular", () => {
    expect(textoFalavel("It's only R$1,00.")).toBe("It's only one Brazilian real.");
  });

  it("reais e centavos", () => {
    expect(textoFalavel("The total is R$ 1.234,56 upfront.")).toBe(
      "The total is one thousand two hundred thirty-four Brazilian reals and fifty-six cents upfront.",
    );
  });

  it("um centavo, no singular", () => {
    expect(textoFalavel("It costs R$0,01.")).toBe("It costs zero Brazilian reals and one cent.");
  });

  it("centavos sem reais inteiros não some o 'reais'", () => {
    expect(textoFalavel("R$0,50 difference.")).toBe("zero Brazilian reals and fifty cents difference.");
  });

  // Achado na revisão de código: o regex antigo truncava em 3 dígitos quando
  // não havia ponto de milhar, e o resto do número sobrava como texto cru —
  // o agente falaria um preço ERRADO pro cliente.
  it("quatro dígitos SEM ponto de milhar não trunca em 3 (R$1500, não R$150+0 solto)", () => {
    expect(textoFalavel("It costs R$1500 today.")).toBe("It costs one thousand five hundred Brazilian reals today.");
  });

  it("cinco dígitos sem ponto, com centavos", () => {
    expect(textoFalavel("Total: R$12345,67")).toBe(
      "Total: twelve thousand three hundred forty-five Brazilian reals and sixty-seven cents",
    );
  });

  it("mesmo valor, COM ponto de milhar, dá o mesmo resultado (regressão de equivalência)", () => {
    expect(textoFalavel("It costs R$1.500 today.")).toBe(textoFalavel("It costs R$1500 today."));
  });
});

describe("textoFalavel — markdown e emoji", () => {
  it("negrito, itálico, tachado e código inline perdem a marcação, não o texto", () => {
    expect(textoFalavel("**Special** _today_: ~~R$50~~ for `R$30`.")).toBe(
      "Special today: fifty Brazilian reals for thirty Brazilian reals.",
    );
  });

  it("link markdown mantém o rótulo e descarta a URL", () => {
    expect(textoFalavel("See the [catalog](https://example.com/catalog).")).toBe("See the catalog.");
  });

  it("URL solta é removida, não lida caractere por caractere", () => {
    expect(textoFalavel("Look here: https://example.com/product?x=1 and message me.")).toBe(
      "Look here: and message me.",
    );
  });

  it("emoji desaparece sem deixar resíduo (seletor de variação incluso)", () => {
    expect(textoFalavel("It's here! 🎉✨ Enjoy 😍❤️")).toBe("It's here! Enjoy");
  });
});

describe("textoFalavel — teto de caracteres", () => {
  it("corta no limite de PALAVRA, nunca no meio de uma palavra", () => {
    const longo = "wordword ".repeat(100).trim(); // 8 chars por palavra + espaço
    const falado = textoFalavel(longo, 50);
    expect(falado.length).toBeLessThanOrEqual(50);
    expect(longo.startsWith(falado)).toBe(true);
    expect(falado.endsWith(" ")).toBe(false);
  });

  it("usa o teto default quando nenhum é passado", () => {
    const longo = "a".repeat(TETO_DE_CARACTERES_FALADOS + 500);
    expect(textoFalavel(longo).length).toBeLessThanOrEqual(TETO_DE_CARACTERES_FALADOS);
  });

  it("texto dentro do teto não é tocado", () => {
    expect(textoFalavel("hi")).toBe("hi");
  });
});

// O que a #491 aprovou: o que não cabe em áudio sai em TEXTO, inteiro. Antes, o
// link sumia ("pague por este link: .") e a resposta longa era cortada no teto —
// no áudio E no texto de reserva da síntese que falha, que é o mesmo `body`.
describe("textoParaFalar — quando a resposta NÃO vira voz", () => {
  it("resposta com link sai em texto (o link não pode sumir)", () => {
    expect(
      textoParaFalar("Done! Pay at this link: https://pay.example.com/abc123 . Let me know if you have questions."),
    ).toBeNull();
  });

  it("link markdown também sai em texto, mesmo sem http", () => {
    expect(textoParaFalar("Book [here](wa.me/5511999999999).")).toBeNull();
  });

  it("resposta acima do teto falado sai em texto, nunca cortada", () => {
    const longa = `${"I'll explain each step carefully. ".repeat(25)}Your appointment is confirmed for Thursday at 3 p.m.`;
    expect(textoFalavel(longa, Infinity).length).toBeGreaterThan(TETO_DE_CARACTERES_FALADOS);
    expect(textoParaFalar(longa)).toBeNull();
  });

  it("resposta que fica vazia depois da limpeza (só emoji) sai em texto", () => {
    expect(textoParaFalar("🎉✨")).toBeNull();
  });

  it("resposta curta e sem link vira o texto falado", () => {
    expect(textoParaFalar("**It costs** R$100 upfront 😍")).toBe("It costs one hundred Brazilian reals upfront");
  });

  it("o turno do agente decide a voz por textoParaFalar, não pelo textoFalavel que corta", () => {
    const fonte = readFileSync("lib/agent-engine/agent/inbound-turn.ts", "utf8");
    expect(fonte).toMatch(/textoParaFalar\(texto\)/);
    expect(fonte).not.toMatch(/textoFalavel\(/);
  });
});
