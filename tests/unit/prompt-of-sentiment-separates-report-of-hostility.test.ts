import { describe, expect, it } from "vitest";

import { DEFAULT_SENTIMENT_THRESHOLD, SENTIMENT_SYSTEM_PROMPT } from "@/lib/ai/prompts/sentiment";


const ANCHORS_OF_REPORT = ["I got blocked on Uber"];
const ANCHORS_OF_HOSTILITY = ["this is absurd"];


const HOSTILITY = [
  "hostility",
  "threat",
  "swearing",
  "aggressive demand",
  "talk to a person",
  "chargeback",
];


const REPORT = ["description of the problem", "problem the person has"];


const ASSUMPTIONS = ["e-commerce", "product/delivery", "disappointment with a product"];

interface Range {
  de: number;
  ate: number;
  texto: string;
}

function faixas(): Range[] {
  return [...SENTIMENT_SYSTEM_PROMPT.matchAll(/^-\s*(\d+\.\d+)–(\d+\.\d+):\s*(.+)$/gm)].map(
    (m) => ({ de: Number(m[1]), ate: Number(m[2]), texto: (m[3] as string).trim() }),
  );
}

function rangeWith(phrase: string): Range | undefined {
  return faixas().find((f) => f.texto.includes(phrase));
}

describe("instrument guards — without this any assertion would pass without looking at anything", () => {
  it("the five ranges of the ruler exist and cover 0 to 1", () => {
    const f = faixas();
    expect(f, "a régua sumiu do prompt — o parser não achou nenhuma faixa").toHaveLength(5);
    expect(f[0]?.de).toBe(0);
    expect(f[4]?.ate).toBe(1);
  });

  it("the measured anchors are in the prompt", () => {
    for (const phrase of [...ANCHORS_OF_REPORT, ...ANCHORS_OF_HOSTILITY]) {
      expect(rangeWith(phrase), `a frase âncora não está em nenhuma faixa: ${phrase}`).toBeDefined();
    }
  });

  it("the threshold actually cuts the ruler in half (otherwise the cases don't distinguish anything)", () => {


    expect(DEFAULT_SENTIMENT_THRESHOLD).toBeGreaterThan(0.2);
    expect(DEFAULT_SENTIMENT_THRESHOLD).toBeLessThan(0.4);
  });
});

describe("the ruler measures hostility towards the service, not the subject of the message", () => {
  it("no niche presumption left in the prompt", () => {
    for (const assumption of ASSUMPTIONS) {
      expect(
        SENTIMENT_SYSTEM_PROMPT.includes(assumption),
        `o prompt ainda presume um nicho: ${assumption}`,
      ).toBe(false);
    }


    expect(SENTIMENT_SYSTEM_PROMPT).toContain("support team");
  });

  it("the sentence in the story is on a track that DOES NOT trigger the passage", () => {
    const range = rangeWith(ANCHORS_OF_REPORT[0] as string);
    expect(range).toBeDefined();
    expect(
      (range as Range).de,
      `a nota mínima da faixa de "${ANCHORS_OF_REPORT[0]}" é ${range?.de}, e o limiar é ${DEFAULT_SENTIMENT_THRESHOLD}: qualquer nota dela aciona a passagem para humano`,
    ).toBeGreaterThan(DEFAULT_SENTIMENT_THRESHOLD);
  });

  it("the hostile phrase is on a track that TRIGGER the passage", () => {
    const range = rangeWith(ANCHORS_OF_HOSTILITY[0] as string);
    expect(range).toBeDefined();
    expect(
      (range as Range).ate,
      `a nota máxima da faixa hostil é ${range?.ate}, e o limiar é ${DEFAULT_SENTIMENT_THRESHOLD}: o worker só passa para humano quando score < limiar`,
    ).toBeLessThan(DEFAULT_SENTIMENT_THRESHOLD);
  });

  it("every track that triggers the passage talks about hostility and none talks about reporting", () => {
    const thatAcionam = faixas().filter((f) => f.ate <= DEFAULT_SENTIMENT_THRESHOLD);
    expect(thatAcionam.length, "nenhuma faixa fica inteira abaixo do limiar").toBeGreaterThan(0);
    for (const range of thatAcionam) {
      expect(
        HOSTILITY.some((brand) => range.texto.includes(brand)),
        `faixa ${range.de}–${range.ate} aciona a passagem sem nomear hostilidade: ${range.texto}`,
      ).toBe(true);
      for (const brand of REPORT) {
        expect(
          range.texto.includes(brand),
          `faixa ${range.de}–${range.ate} aciona a passagem por RELATAR o problema: ${range.texto}`,
        ).toBe(false);
      }
    }
  });

  it("no track above the threshold reports hostility", () => {
    const above = faixas().filter((f) => f.de >= DEFAULT_SENTIMENT_THRESHOLD);
    expect(above.length, "a régua não tem faixa neutra nem positiva").toBeGreaterThan(0);
    for (const range of above) {
      for (const brand of HOSTILITY) {
        expect(
          range.texto.includes(brand),
          `faixa ${range.de}–${range.ate} (acima do limiar) acusa hostilidade: ${range.texto}`,
        ).toBe(false);
      }
    }
  });
});
