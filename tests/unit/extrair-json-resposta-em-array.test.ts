import { describe, expect, it, vi } from "vitest";

import { parseValidatorInterpretation } from "../../lib/agent-engine/agent/flow-validate";
import { parseFollowupClassification, parseWaitPlan } from "../../lib/agent-engine/agent/followup-flow-classify";
import { parseIntentVerdict } from "../../lib/agent-engine/agent/intent-classifier";
import type { Logger } from "../../lib/agent-engine/obs/logger";
import { parseJailbreakClassification } from "../../lib/agent-engine/guardrails/jailbreak/classifier";
import { parsePromiseClassification } from "../../lib/agent-engine/guardrails/promise/semantic";
import { extractJsonObjectFromText } from "../../lib/agent-engine/texto/extrair-json-do-texto";
import { extrairJson } from "../../lib/onboarding/sugerir-funil";

const ANSWER_IN_ARRAY = (object: string) => `[${object}]`;

describe("extractObjetoJsonDoTexto — only returns object", () => {
  it("finds the object within an array at the top", () => {
    expect(extractJsonObjectFromText('[{"a":1}]')).toEqual({ a: 1 });
  });

  it("objectless array and scalar JSON are not response: null", () => {
    expect(extractJsonObjectFromText("[1,2]")).toBeNull();
    expect(extractJsonObjectFromText('"texto"')).toBeNull();
    expect(extractJsonObjectFromText("42")).toBeNull();
  });
});

describe("readers read the entire response inside the array, as the old clipping read", () => {
  it("suggest-funnel", () => {
    expect(extrairJson(ANSWER_IN_ARRAY('{"nome":"Quadro A","etapas":[]}'))).toEqual({
      nome: "Quadro A",
      etapas: [],
    });
  });

  it("flow-validate", () => {
    expect(parseValidatorInterpretation(ANSWER_IN_ARRAY('{"respostas":[{"campo":"ano","valor":"2020"}]}'))).toEqual({
      respostas: [{ campo: "ano", valor: "2020" }],
    });
  });

  it("followup-flow-classify — class", () => {
    expect(parseFollowupClassification(ANSWER_IN_ARRAY('{"class":"hot"}'), ["hot", "cold"])).toBe("hot");
  });

  it("followup-flow-classify — wait plan", () => {
    expect(
      parseWaitPlan(ANSWER_IN_ARRAY('{"esperas":[{"node_id":"n1","aguardar_ms":1000,"motivo":"m"}]}'), ["n1"]),
    ).toEqual([{ node_id: "n1", aguardar_ms: 1000, motivo: "m" }]);
  });

  it("intent-classifier", () => {
    const members = [{ intentName: "vendas", intentDescription: "quer comprar", agentId: "a-1", examples: [] }];
    expect(parseIntentVerdict(ANSWER_IN_ARRAY('{"intent":"vendas","confidence":0.9}'), members)).toEqual({
      intentName: "vendas",
      confidence: 0.9,
    });
  });

  it("jailbreak guardrail — a `high` in array remains marked", () => {
    expect(parseJailbreakClassification(ANSWER_IN_ARRAY('{"level":"high","reason":"x"}'))).toEqual({
      flag: true,
      level: "high",
      reason: "x",
    });
  });

  it("promise guardrail — reads the promise in array, without warn", () => {
    const warn = vi.fn();
    const log: Logger = { info: vi.fn(), warn, error: vi.fn() };
    expect(parsePromiseClassification(ANSWER_IN_ARRAY('{"isPromise":true,"suspectPhrase":"x"}'), "x", log)).toEqual({
      isPromise: true,
      suspectPhrase: "x",
      prometeuRetornoHumano: false,
      retornoSoDoAssistente: false,
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it("promise guardrail — objectless array is fail-open WITH warn", () => {
    const warn = vi.fn();
    const log: Logger = { info: vi.fn(), warn, error: vi.fn() };
    expect(parsePromiseClassification("[1,2]", "x", log)).toEqual({
      isPromise: false,
      suspectPhrase: null,
      prometeuRetornoHumano: false,
      retornoSoDoAssistente: false,
    });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('fail-open p/ "sem promessa"'), {
      event: "promise_semantic_parse_fail",
      reason: "no_json",
    });
  });
});
