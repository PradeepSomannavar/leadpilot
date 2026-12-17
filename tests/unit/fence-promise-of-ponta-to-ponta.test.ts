import { describe, expect, it } from "vitest";

import fs from "node:fs";
import path from "node:path";

import {
  casePromiseGate,
  type GateContext,
} from "@/lib/agent-engine/guardrails/before-send";
import { parsePromiseClassification } from "@/lib/agent-engine/guardrails/promise/semantic";

function withCtx(body: string, extra: Partial<GateContext> = {}) {
  return {
    body,
    casesEnabled: true,
    hasOpenCase: false,
    openedCaseThisTurn: false,
    ...extra,
  } as never;
}

function withCtxSemantico(body: string, extra: Partial<GateContext> = {}) {
  return {
    body,
    casesEnabled: true,
    hasOpenCase: false,
    openedCaseThisTurn: false,
    semanticPromise: {
      isPromise: false,
      suspectPhrase: null,
      prometeuRetornoHumano: true,
      retornoSoDoAssistente: false,
    },
    ...extra,
  } as never;
}

const phrasesThatPrometemReturn = [
  "Vou encaminhar as informações do site imobiliário para análise e te retorno com a proposta.",
  "Vou encaminhar as informações para a equipe e te retorno com a proposta.",
  "Vou encaminhar para o responsável e te retorno.",
  "Vou analisar e te retorno com a proposta.",
  "Te retorno com a proposta em breve.",
  "Vou levar isso para avaliação interna e te dou um retorno.",
  "Vou passar para o setor comercial montar o orçamento.",
];

const INDEXES_THAT_LEXICO_CATCHES = new Set([2, 6]);

const speechesInocentes = [
  "Bom dia! Como posso ajudar?",
  "Nosso horário é de segunda a sexta, das 8h às 18h.",
  "Qual prazo você julga ideal?",
  "Consigo te oferecer quinta às 14h ou sexta às 10h.",
];

describe("fence promise from end to end", () => {
  it.each(phrasesThatPrometemReturn)(
    "WITH the semantic layer, VETA without open case: %s",
    (phrase) => {
      const verdict = casePromiseGate.evaluate(withCtxSemantico(phrase));
      expect(verdict.pass).toBe(false);
      if (!verdict.pass) {
        expect(verdict.code).toBe("case_promise_without_case");
      }
    },
  );

  it.each(phrasesThatPrometemReturn.map((phrase, i) => [i, phrase] as const))(
    "WITHOUT the semantic layer the leak RETURN — only the lexicon vetoes (index %i): %s",
    (i, phrase) => {
      const verdict = casePromiseGate.evaluate(withCtx(phrase));
      if (INDEXES_THAT_LEXICO_CATCHES.has(i)) {
        expect(verdict.pass, `a frase ${i} deveria ser vetada pelo léxico`).toBe(false);
        if (!verdict.pass) {
          expect(verdict.code).toBe("case_promise_without_case");
        }
      } else {
        expect(
          verdict.pass,
          `a frase ${i} vaza sem a camada semântica — reabrir isto exige decisão de produto`,
        ).toBe(true);
      }
    },
  );

  it.each(speechesInocentes)(
    "CONTROL — does not veto innocent speech: %s",
    (phrase) => {
      const verdict = casePromiseGate.evaluate(withCtx(phrase));
      expect(verdict.pass).toBe(true);
    },
  );

  it.each(phrasesThatPrometemReturn)(
    "with a case already open, none are vetoed: %s",
    (phrase) => {
      const verdict = casePromiseGate.evaluate(withCtx(phrase, { hasOpenCase: true }));
      expect(verdict.pass).toBe(true);
    },
  );

  it("the semantic field is OPTIONAL — without it, the gate falls into the lexicon", () => {
    const phraseThatLexicoCatches = phrasesThatPrometemReturn[2]!;
    const phraseThatLexicoNotCatches = phrasesThatPrometemReturn[0]!;

    const verdictVeta = casePromiseGate.evaluate(withCtx(phraseThatLexicoCatches));
    expect(verdictVeta.pass).toBe(false);

    const verdictPasses = casePromiseGate.evaluate(withCtx(phraseThatLexicoNotCatches));
    expect(verdictPasses.pass).toBe(true);
  });
});

describe("fence promise — follow-up scheduled as destination (option a)", () => {
  const AGENDADO = { followup: { disponivel: true, agendadoNesteTurno: true } };
  const WITHOUT_SCHEDULE = { followup: { disponivel: true, agendadoNesteTurno: false } };
  const verdictLocal = (promised: boolean, onlyAssistant: boolean) => ({
    semanticPromise: {
      isPromise: false,
      suspectPhrase: null,
      prometeuRetornoHumano: promised,
      retornoSoDoAssistente: onlyAssistant,
    },
  });
  const ctx = (body: string, extra: Partial<GateContext>) =>
    ({ body, casesEnabled: true, hasOpenCase: false, openedCaseThisTurn: false, ...extra }) as never;

  it.each([
    "Vou encaminhar as informações para a equipe e te retorno com a proposta.",
    "Vou encaminhar as informações do site imobiliário para análise e te retorno com a proposta.",
  ])("(i) COMPANY promise + scheduled follow-up remains VETED, without mentioning follow-up: %s", (phrase) => {
    const v = casePromiseGate.evaluate(ctx(phrase, { ...verdictLocal(true, false), ...AGENDADO }));
    expect(v.pass).toBe(false);
    if (!v.pass) {
      expect(v.code).toBe("case_promise_without_case");
      expect(v.reason).toContain("open_human_case");
      expect(v.reason).not.toContain("schedule_followup");
    }
  });

  const PHRASE_ASSISTANT = "Combinado! Te retorno amanhã de manhã.";

  it("(ii) promise from the ASSISTANT + scheduled follow-up PASS", () => {
    const v = casePromiseGate.evaluate(ctx(PHRASE_ASSISTANT, { ...verdictLocal(true, true), ...AGENDADO }));
    expect(v.pass).toBe(true);
  });

  it("(iii) the same sentence WITHOUT follow-up is vetoed and offers both solutions", () => {
    const v = casePromiseGate.evaluate(ctx(PHRASE_ASSISTANT, { ...verdictLocal(true, true), ...WITHOUT_SCHEDULE }));
    expect(v.pass).toBe(false);
    if (!v.pass) {
      expect(v.reason).toContain("schedule_followup");
      expect(v.reason).toContain("open_human_case");
    }
  });

  it("(iii-b) agent WITHOUT the follow-up tool: the veto does not teach a tool he does not have", () => {
    const v = casePromiseGate.evaluate(
      ctx(PHRASE_ASSISTANT, {
        ...verdictLocal(true, true),
        followup: { disponivel: false, agendadoNesteTurno: false },
      }),
    );
    expect(v.pass).toBe(false);
    if (!v.pass) expect(v.reason).not.toContain("schedule_followup");
  });

  it.each([
    ["sem o campo novo", '{"isPromise": false, "suspectPhrase": null, "prometeuRetornoHumano": true}'],
    [
      "campo com tipo trocado",
      '{"isPromise": false, "suspectPhrase": null, "prometeuRetornoHumano": true, "retornoSoDoAssistente": "true"}',
    ],
  ])("(iv) classifier %s + scheduled follow-up: the veto remains", (label, output) => {
    const semanticPromise = parsePromiseClassification(output, PHRASE_ASSISTANT);
    const v = casePromiseGate.evaluate(ctx(PHRASE_ASSISTANT, { semanticPromise, ...AGENDADO }));
    expect(v.pass).toBe(false);
  });

  it("(iv) failed parse: the scheduled follow-up does not change the verdict of any of the seven sentences", () => {
    for (const phrase of [...phrasesThatPrometemReturn, PHRASE_ASSISTANT]) {
      const semanticPromise = parsePromiseClassification("desculpe, não consegui", phrase);
      const withValue = casePromiseGate.evaluate(ctx(phrase, { semanticPromise, ...AGENDADO }));
      const without = casePromiseGate.evaluate(ctx(phrase, { semanticPromise, ...WITHOUT_SCHEDULE }));
      expect(withValue.pass, phrase).toBe(without.pass);
    }

    const lexico = phrasesThatPrometemReturn[2]!;
    const semanticPromise = parsePromiseClassification("desculpe, não consegui", lexico);
    expect(casePromiseGate.evaluate(ctx(lexico, { semanticPromise, ...AGENDADO })).pass).toBe(false);
  });

  it("(v) phrase that the LEXICO picks up + scheduled follow-up remains vetoed, even if the model gets it wrong", () => {


    const phrase = phrasesThatPrometemReturn[2]!;
    const v = casePromiseGate.evaluate(ctx(phrase, { ...verdictLocal(true, true), ...AGENDADO }));
    expect(v.pass).toBe(false);
    if (!v.pass) expect(v.reason).not.toContain("schedule_followup");
  });

  it("wiring: the shift schedules the follow-up only AFTER the scheduling is successful, and passes it to the gate", () => {
    const source = fs.readFileSync(path.join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"), "utf8");
    const block = source.slice(source.indexOf("rawTools.schedule_followup = tool("));
    const failure = block.indexOf("if (!res.ok)");
    const brand = block.indexOf("followupAgendadoNesteTurno = true");
    expect(failure).toBeGreaterThan(-1);
    expect(brand).toBeGreaterThan(failure);
    expect(source).toMatch(/agendadoNesteTurno:\s*followupAgendadoNesteTurno/);
  });
});

describe("fence promise — return of OWN assistant via lexicon (issue #2916)", () => {
  const AGENDADO = { followup: { disponivel: true, agendadoNesteTurno: true } };
  const WITHOUT_SCHEDULE = { followup: { disponivel: true, agendadoNesteTurno: false } };
  const ctx = (body: string, extra: Partial<GateContext> = {}) =>
    ({ body, casesEnabled: true, hasOpenCase: false, openedCaseThisTurn: false, ...extra }) as never;


  const CASE_MEASURED = "Combinado, retomamos daqui a duas horas.";

  const FAMILY = [
    CASE_MEASURED,
    "Combinado! Te chamo mais tarde.",
    "Perfeito, volto a falar com você depois.",
    "A gente se fala mais tarde, então.",
  ];

  it("vetoes the MEASURED CASE of the issue without scheduled follow-up (the defect)", () => {
    const v = casePromiseGate.evaluate(ctx(CASE_MEASURED, WITHOUT_SCHEDULE));
    expect(v.pass).toBe(false);
    if (!v.pass) {
      expect(v.code).toBe("case_promise_without_case");
      expect(v.reason).toContain("schedule_followup");
    }
  });

  it.each(FAMILY)("vetoes the lexicon family without scheduled follow-up: %s", (phrase) => {
    const v = casePromiseGate.evaluate(ctx(phrase, WITHOUT_SCHEDULE));
    expect(v.pass).toBe(false);
    if (!v.pass) {
      expect(v.code).toBe("case_promise_without_case");
      expect(v.reason).toContain("schedule_followup");
    }
  });

  it.each(FAMILY)("PASSES when the follow-up was scheduled on the shift: %s", (phrase) => {
    expect(casePromiseGate.evaluate(ctx(phrase, AGENDADO)).pass).toBe(true);
  });

  it("agent WITHOUT the follow-up tool: the veto does not teach a tool he does not have", () => {
    const v = casePromiseGate.evaluate(
      ctx(CASE_MEASURED, { followup: { disponivel: false, agendadoNesteTurno: false } }),
    );
    expect(v.pass).toBe(false);
    if (!v.pass) expect(v.reason).not.toContain("schedule_followup");
  });

  it.each([
    "Consigo te oferecer quinta às 14h ou sexta às 10h.",
    "Bom dia! Como posso ajudar?",
    "Qual prazo você julga ideal?",
    "Quer retomar de onde paramos?",
    "Vamos retomar o agendamento: prefere segunda ou terça?",
  ])("CONTROL — innocent speech continues to pass: %s", (phrase) => {
    expect(casePromiseGate.evaluate(ctx(phrase, WITHOUT_SCHEDULE)).pass).toBe(true);
  });

  it.each([


    "Te retorno com a proposta em breve.",
    "Vou encaminhar as informações do site imobiliário para análise e te retorno com a proposta.",
  ])("CONTROL — promise of CONTENT is not from the new lexicon (continues with the semantics): %s", (phrase) => {
    expect(casePromiseGate.evaluate(ctx(phrase, WITHOUT_SCHEDULE)).pass).toBe(true);
  });

  it("border: human target AND assistant's return in the SAME sentence → the veto asks for CASE", () => {
    const phrase = "Vou encaminhar para a equipe e retomamos daqui a duas horas.";
    const v = casePromiseGate.evaluate(ctx(phrase, WITHOUT_SCHEDULE));
    expect(v.pass).toBe(false);
    if (!v.pass) {
      expect(v.code).toBe("case_promise_without_case");
      expect(v.reason).toContain("open_human_case");
      expect(v.reason).not.toContain("schedule_followup");
    }
  });

  it("residue of #2916: casesEnabled=false DOES NOT release the wizard's return without follow-up", () => {
    const v = casePromiseGate.evaluate(ctx(CASE_MEASURED, { ...WITHOUT_SCHEDULE, casesEnabled: false }));
    expect(v.pass).toBe(false);
    if (!v.pass) {
      expect(v.code).toBe("followup_promise_without_followup");
      expect(v.reason).toContain("schedule_followup");
    }
  });

  it("residue of #2916: casesEnabled=false with the return SCHEDULED passes", () => {
    const v = casePromiseGate.evaluate(ctx(CASE_MEASURED, { ...AGENDADO, casesEnabled: false }));
    expect(v.pass).toBe(true);
  });

  it("short circuits continue to apply to the new lexicon: if ALREADY opened PASS", () => {
    const v = casePromiseGate.evaluate(ctx(CASE_MEASURED, { ...WITHOUT_SCHEDULE, hasOpenCase: true }));
    expect(v.pass).toBe(true);
    const v2 = casePromiseGate.evaluate(ctx(CASE_MEASURED, { ...WITHOUT_SCHEDULE, openedCaseThisTurn: true }));
    expect(v2.pass).toBe(true);
  });
});
