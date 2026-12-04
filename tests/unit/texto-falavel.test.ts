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
  ])("%i → %s", (n, expected) => {
    expect(porExtenso(n)).toBe(expected);
  });
});

describe("textSpeakable — currency", () => {
  it("round value in reais, without cents said", () => {
    expect(textoFalavel("It costs R$100 upfront.")).toBe("It costs one hundred Brazilian reals upfront.");
  });

  it("um real, no singular", () => {
    expect(textoFalavel("It's only R$1,00.")).toBe("It's only one Brazilian real.");
  });

  it("reais and cents", () => {
    expect(textoFalavel("The total is R$ 1.234,56 upfront.")).toBe(
      "The total is one thousand two hundred thirty-four Brazilian reals and fifty-six cents upfront.",
    );
  });

  it("a penny, in the singular", () => {
    expect(textoFalavel("It costs R$0,01.")).toBe("It costs zero Brazilian reals and one cent.");
  });

  it("cents without whole reais do not add up to 'reais'", () => {
    expect(textoFalavel("R$0,50 difference.")).toBe("zero Brazilian reals and fifty cents difference.");
  });

  it("four digits WITHOUT thousands point does not truncate into 3 (R$1500, not R$150+0 loose)", () => {
    expect(textoFalavel("It costs R$1500 today.")).toBe("It costs one thousand five hundred Brazilian reals today.");
  });

  it("five digits without a period, with cents", () => {
    expect(textoFalavel("Total: R$12345,67")).toBe(
      "Total: twelve thousand three hundred forty-five Brazilian reals and sixty-seven cents",
    );
  });

  it("same value, WITH thousands point, gives the same result (equivalence regression)", () => {
    expect(textoFalavel("It costs R$1.500 today.")).toBe(textoFalavel("It costs R$1500 today."));
  });
});

describe("textoFalavel — markdown e emoji", () => {
  it("bold, italics, strikethrough, and inline code lose the markup, not the text", () => {
    expect(textoFalavel("**Special** _today_: ~~R$50~~ for `R$30`.")).toBe(
      "Special today: fifty Brazilian reals for thirty Brazilian reals.",
    );
  });

  it("markdown link keeps the label and discards the URL", () => {
    expect(textoFalavel("See the [catalog](https://example.com/catalog).")).toBe("See the catalog.");
  });

  it("Loose URL is removed, not read character by character", () => {
    expect(textoFalavel("Look here: https://example.com/product?x=1 and message me.")).toBe(
      "Look here: and message me.",
    );
  });

  it("emoji disappears without leaving residue (variation selector included)", () => {
    expect(textoFalavel("It's here! 🎉✨ Enjoy 😍❤️")).toBe("It's here! Enjoy");
  });
});

describe("textSpeakable — character ceiling", () => {
  it("cuts at the WORD limit, never in the middle of a word", () => {
    const long = "wordword ".repeat(100).trim();
    const spoken = textoFalavel(long, 50);
    expect(spoken.length).toBeLessThanOrEqual(50);
    expect(long.startsWith(spoken)).toBe(true);
    expect(spoken.endsWith(" ")).toBe(false);
  });

  it("uses the default ceiling when none is passed", () => {
    const long = "a".repeat(TETO_DE_CARACTERES_FALADOS + 500);
    expect(textoFalavel(long).length).toBeLessThanOrEqual(TETO_DE_CARACTERES_FALADOS);
  });

  it("text inside the ceiling is not touched", () => {
    expect(textoFalavel("hi")).toBe("hi");
  });
});

describe("textToSpeak — when the answer does NOT become a voice", () => {
  it("response with link comes out in text (the link cannot disappear)", () => {
    expect(
      textoParaFalar("Done! Pay at this link: https://pay.example.com/abc123 . Let me know if you have questions."),
    ).toBeNull();
  });

  it("markdown link also comes out in text, even without http", () => {
    expect(textoParaFalar("Book [here](wa.me/5511999999999).")).toBeNull();
  });

  it("response above the spoken ceiling comes out in text, never cut", () => {
    const longLocal = `${"I'll explain each step carefully. ".repeat(25)}Your appointment is confirmed for Thursday at 3 p.m.`;
    expect(textoFalavel(longLocal, Infinity).length).toBeGreaterThan(TETO_DE_CARACTERES_FALADOS);
    expect(textoParaFalar(longLocal)).toBeNull();
  });

  it("response that is empty after cleaning (only emoji) comes out in text", () => {
    expect(textoParaFalar("🎉✨")).toBeNull();
  });

  it("short answer without link becomes spoken text", () => {
    expect(textoParaFalar("**It costs** R$100 upfront 😍")).toBe("It costs one hundred Brazilian reals upfront");
  });

  it("the agent's turn decides the voice by textToSpeak, not by textSpeakable that cuts", () => {
    const source = readFileSync("lib/agent-engine/agent/inbound-turn.ts", "utf8");
    expect(source).toMatch(/textoParaFalar\(texto\)/);
    expect(source).not.toMatch(/textoFalavel\(/);
  });
});
