import { describe, expect, it } from "vitest";

import {
  redacaoQuePassaNaJanela,
  redacoesDoPasso,
  redacoesNaOrdemDaVez,
  redacaoDaVez,
} from "@/lib/followup/variacoes-do-passo";
import { SPINNING_DEFAULTS, type SpinningKnobs } from "@/lib/agent-engine/spinning/defaults";
import { hashNormalized, normalizeCopy } from "@/lib/agent-engine/spinning/engine";

const KNOBS: SpinningKnobs = { ...SPINNING_DEFAULTS };
const CONTACT = "contato-1";


function window(...texts: string[]) {
  return texts.map((text) => {
    const normalizedText = normalizeCopy(text);
    return { normalizedText, normalizedHash: hashNormalized(normalizedText) };
  });
}

const A = "Oi Ana, separamos uma condição especial para você e para a sua equipe.";
const B = "Ana, o time liberou uma condição especial e eu queria te contar hoje.";
const C = "Passando para falar da condição que abrimos: ela vale até sexta, Ana.";

describe("redacoesNaOrdemDaVez", () => {
  it("the favorite in the rotation comes first, and the rotation does not repeat the wording", () => {
    const drafts = [A, B, C];
    for (let sent = 0; sent < 6; sent++) {
      const order = redacoesNaOrdemDaVez(drafts, CONTACT, sent);
      expect(order[0]).toBe(redacaoDaVez(drafts, CONTACT, sent));
      expect(new Set(order).size).toBe(3);
      expect(order).toHaveLength(3);
    }
  });

  it("single compose step returns the same list as a", () => {
    expect(redacoesNaOrdemDaVez(["única"], CONTACT, 7)).toEqual(["única"]);
  });

  it("is deterministic: the same state returns the same order", () => {
    expect(redacoesNaOrdemDaVez([A, B, C], CONTACT, 2)).toEqual(redacoesNaOrdemDaVez([A, B, C], CONTACT, 2));
  });
});

describe("redacaoQuePassaNaJanela", () => {
  it("⭐ empty window: the favorite one leaves the rotation — today’s byte by byte", () => {
    const order = redacoesNaOrdemDaVez([A, B, C], CONTACT, 0);
    expect(redacaoQuePassaNaJanela(order, [], KNOBS)).toBe(order[0]);
  });

  it("⭐ choose the one with the SMALLEST collision — not the first one that passes", () => {
    const order = redacoesNaOrdemDaVez([A, B, C], CONTACT, 0);
    expect(redacaoQuePassaNaJanela(order, window(A, B), KNOBS)).toBe(C);
  });

  it("⭐ when ALL collide returns null — this is the signal to DELAY, not to skip", () => {
    expect(redacaoQuePassaNaJanela([A, B, C], window(A, A, B, B, C, C), KNOBS)).toBeNull();
  });

  it("short text is exempted by the lock's own allowlist and passes", () => {
    const short = "ok";
    expect(redacaoQuePassaNaJanela([short], window(short, short, short), KNOBS)).toBe(short);
  });

  it("collision tie remains with rotation preferred", () => {

    const order = redacoesNaOrdemDaVez([A, B], CONTACT, 3);
    expect(redacaoQuePassaNaJanela(order, [], KNOBS)).toBe(order[0]);
  });
});

describe("the number of submissions that the window accepts (the issue account)", () => {
  function sendsAccepted(drafts: string[], limit = 8): string[] {
    const accepted: string[] = [];
    let windowCurrent = window();
    for (let returns = 0; returns < limit; returns++) {
      const order = redacoesNaOrdemDaVez(drafts, `contato-${returns}`, 0);
      const chosen = redacaoQuePassaNaJanela(order, windowCurrent, KNOBS);
      if (chosen === null) break;
      accepted.push(chosen);
      windowCurrent = [...window(chosen), ...windowCurrent];
    }
    return accepted;
  }

  it("three really different essays spend MORE than three just changing the greeting", () => {
    const greeting = [
      "Oi Ana, separamos uma condição especial para você e para a sua equipe hoje.",
      "Olá Ana, separamos uma condição especial para você e para a sua equipe hoje.",
      "E aí Ana, separamos uma condição especial para você e para a sua equipe hoje.",
    ];
    const acceptedWithGreeting = sendsAccepted(greeting);
    const acceptedDistinct = sendsAccepted([A, B, C]);


    expect(acceptedWithGreeting.length).toBeLessThan(acceptedDistinct.length);
    expect(acceptedDistinct.length).toBeGreaterThanOrEqual(3);
  });

  it("single wording keeps stopping on the lock — the window doesn't create text", () => {
    expect(sendsAccepted([A]).length).toBeLessThanOrEqual(2);
  });
});

describe("redacoesDoPasso follows the source of the essays", () => {
  it("body first, variations later", () => {
    expect(redacoesDoPasso({ body: A, variacoes: [B, C] })).toEqual([A, B, C]);
  });
});
