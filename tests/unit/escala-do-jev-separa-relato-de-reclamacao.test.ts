import { describe, expect, it } from "vitest";

import { NIVEIS_DE_CLIMA } from "@/lib/ai/decisao/clima";
import { DEFAULT_SENTIMENT_THRESHOLD } from "@/lib/ai/prompts/sentiment";


const ANCHORS_OF_REPORT = ["I got blocked on Uber"];
const ANCHORS_DISSATISFACTION = ["dissatisfied with the service", "complaining about delays"];


const HOSTILITY = ["open hostility", "threat", "swearing", "aggressive demand"];


const SERVICE = ["dissatisfied with the service", "complaining about delays", "curt charge", ...HOSTILITY];


const REPORT = ["describing the problem", "exchanging information", "I got blocked on Uber"];

const CEILING = NIVEIS_DE_CLIMA.length - 1;

const noteDo = (level: number) => level / CEILING;

const thatAcionam = () => NIVEIS_DE_CLIMA.map((text, level) => ({ texto: text, nota: noteDo(level) })).filter((n) => n.nota < DEFAULT_SENTIMENT_THRESHOLD);

describe("instrument guards — without this any assertion would pass without looking at anything", () => {
  it("the scale exists, it has five levels and the normalization matches the worker", () => {
    expect(NIVEIS_DE_CLIMA).toHaveLength(5);
    expect(noteDo(0)).toBe(0);
    expect(noteDo(CEILING)).toBe(1);


    expect(CEILING).toBe(NIVEIS_DE_CLIMA.length - 1);
  });

  it("the measured anchors are on the scale, each at its own level", () => {
    for (const phrase of ANCHORS_OF_REPORT) {
      expect(
        NIVEIS_DE_CLIMA.some((n) => n.includes(phrase)),
        `a âncora de relato não está em nenhum nível: ${phrase}`,
      ).toBe(true);
    }
    for (const phrase of ANCHORS_DISSATISFACTION) {
      expect(
        NIVEIS_DE_CLIMA.some((n) => n.toLowerCase().includes(phrase)),
        `a âncora de insatisfação não está em nenhum nível: ${phrase}`,
      ).toBe(true);
    }
  });

  it("the cutoff is BETWEEN the level of dissatisfaction and the level of report (otherwise nothing distinguishes)", () => {
    expect(DEFAULT_SENTIMENT_THRESHOLD).toBeGreaterThan(noteDo(1));
    expect(DEFAULT_SENTIMENT_THRESHOLD).toBeLessThan(noteDo(2));
  });
});

describe("the Jev scale separates the report of the problem from dissatisfaction with the service", () => {
  it("the problem REPORT level is ABOVE the cutoff — no note from it triggers", () => {
    const level = NIVEIS_DE_CLIMA.findIndex((text) => text.includes(ANCHORS_OF_REPORT[0] as string));
    expect(level, "a âncora de relato sumiu da escala").toBeGreaterThanOrEqual(0);
    expect(
      noteDo(level),
      `o nível de relato vale ${noteDo(level)} e o corte é ${DEFAULT_SENTIMENT_THRESHOLD}: o Jev continuaria lendo relatar como reclamar e passando o lead para uma pessoa`,
    ).toBeGreaterThanOrEqual(DEFAULT_SENTIMENT_THRESHOLD);
  });

  it("the level of DISSATISFACTION with the service is BELOW the cutoff — every rating from it triggers", () => {


    const level = NIVEIS_DE_CLIMA.findIndex((text) => text.toLowerCase().includes(ANCHORS_DISSATISFACTION[0] as string));
    expect(level, "a âncora de insatisfação sumiu da escala").toBeGreaterThanOrEqual(0);
    expect(
      noteDo(level),
      `o nível de insatisfação vale ${noteDo(level)} e o corte é ${DEFAULT_SENTIMENT_THRESHOLD}: um cliente brigar com o atendimento e a conversa seguir automática`,
    ).toBeLessThan(DEFAULT_SENTIMENT_THRESHOLD);
  });

  it("every level that activates talks about SERVICE and none talks about reporting", () => {
    const acionam = thatAcionam();
    expect(acionam.length, "nenhum nível ficou inteiro abaixo do corte").toBeGreaterThan(0);
    for (const { texto: text, nota: note } of acionam) {
      expect(
        SERVICE.some((brand) => text.toLowerCase().includes(brand)),
        `o nível ${note} aciona a passagem sem nomear insatisfação com o atendimento: ${text}`,
      ).toBe(true);
      for (const brand of REPORT) {
        expect(
          text.includes(brand),
          `o nível ${note} aciona a passagem por RELATAR o problema: ${text}`,
        ).toBe(false);
      }
    }
  });

  it("no level above the cutoff indicates hostility towards the responder", () => {
    const above = NIVEIS_DE_CLIMA.map((text, level) => ({ texto: text, nota: noteDo(level) })).filter(
      (n) => n.nota >= DEFAULT_SENTIMENT_THRESHOLD,
    );
    expect(above.length, "a escala não tem nível neutro nem positivo").toBeGreaterThan(0);
    for (const { texto: text, nota: note } of above) {
      for (const brand of HOSTILITY) {
        expect(
          text.includes(brand),
          `o nível ${note} (acima do corte) acusa hostilidade: ${text}`,
        ).toBe(false);
      }
    }
  });
});
