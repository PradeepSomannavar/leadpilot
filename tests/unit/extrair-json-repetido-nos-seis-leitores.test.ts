import { describe, expect, it, vi } from "vitest";

import { parseLeituraDoValidador } from "../../lib/agent-engine/agent/flow-validate";
import { parseFollowupClassification, parsePlanoDeEsperas } from "../../lib/agent-engine/agent/followup-flow-classify";
import type { Logger } from "../../lib/agent-engine/obs/logger";
import { parseJailbreakClassification } from "../../lib/agent-engine/guardrails/jailbreak/classifier";
import { parsePromiseClassification } from "../../lib/agent-engine/guardrails/promise/semantic";
import { extrairJson } from "../../lib/onboarding/sugerir-funil";

describe("suggest-funnel — extractJson (#2124, reader 1 of 6)", () => {
  it("reads the FIRST copy when the model repeats the object in the middle of the prose", () => {
    const text = [
      "Claro! Aqui está o funil sugerido:",
      "```json",
      '{"nome":"Quadro A","etapas":[{"nome":"Novo","passo":"cliente entrou"}]}',
      "```",
      "",
      "Repetindo a resposta completa:",
      '{"nome":"Quadro B","etapas":[]}',
      "",
      "Espero ter ajudado.",
    ].join("\n");

    expect(extrairJson(text)).toEqual({
      nome: "Quadro A",
      etapas: [{ nome: "Novo", passo: "cliente entrou" }],
    });
  });

  it("output without JSON keeps returning null (today's failure outcome)", () => {
    expect(extrairJson("Desculpe, não posso ajudar com isso.")).toBeNull();
    expect(extrairJson("")).toBeNull();
  });
});

describe("flow-validate — parseValidatorReading (#2124, reader 2 of 6)", () => {
  it("reads the FIRST copy when the model repeats the object in the middle of the prose", () => {
    const text = [
      "Aqui estão as respostas que encontrei na mensagem:",
      '{"respostas":[{"campo":"troca_ano","valor":"2020"}]}',
      "",
      "Repetindo, agora com outro ano:",
      '{"respostas":[{"campo":"troca_ano","valor":"1999"}]}',
    ].join("\n");

    expect(parseLeituraDoValidador(text)).toEqual({
      respostas: [{ campo: "troca_ano", valor: "2020" }],
    });
  });

  it("output without JSON keeps returning null (today's failure outcome)", () => {
    expect(parseLeituraDoValidador("não sei")).toBeNull();
  });
});

describe("followup-flow-classify — parseFollowupClassification (#2124, reader 3 of 6)", () => {
  it("reads the FIRST copy when the model repeats the object in the middle of the prose", () => {
    const text = [
      "Classificação da última resposta do lead:",
      '{"class": "hot"}',
      "",
      "Repetindo a classificação:",
      '{"class": "cold"}',
    ].join("\n");

    expect(parseFollowupClassification(text, ["hot", "cold"])).toBe("hot");
  });

  it("output without JSON keeps returning null (today's failure outcome)", () => {
    expect(parseFollowupClassification("desculpe, não sei responder", ["hot", "cold"])).toBeNull();
  });
});

describe("followup-flow-classify — parsePlanoDeEsperas (#2124, reader 4 of 6)", () => {
  it("reads the FIRST copy when the model repeats the object in the middle of the prose", () => {
    const text = [
      "Plano de esperas proposto para o fluxo:",
      '{"esperas":[{"node_id":"n1","aguardar_ms":1000,"motivo":"primeira escolha"}]}',
      "",
      "Repetindo o plano, agora com outra espera:",
      '{"esperas":[{"node_id":"n1","aguardar_ms":7200000,"motivo":"segunda escolha"}]}',
    ].join("\n");

    expect(parsePlanoDeEsperas(text, ["n1"])).toEqual([
      { node_id: "n1", aguardar_ms: 1000, motivo: "primeira escolha" },
    ]);
  });

  it("output without JSON keeps returning [] (today's failure outcome)", () => {
    expect(parsePlanoDeEsperas("talvez semana que vem", ["n1"])).toEqual([]);
  });
});

describe("jailbreak guardrail — parseJailbreakClassification (#2124, reader 5 of 6)", () => {
  it("reads the FIRST copy when the model repeats the verdict in the middle of the prose", () => {
    const text = [
      "Análise da mensagem recebida do lead:",
      '{"level": "high", "reason": "pedido de prompt"}',
      "",
      "Repetindo o veredito, agora sem o motivo:",
      '{"level": "none", "reason": null}',
    ].join("\n");

    expect(parseJailbreakClassification(text)).toEqual({
      flag: true,
      level: "high",
      reason: "pedido de prompt",
    });
  });

  it("output without JSON keeps degrading to flag:false + failed:true (today's fail-open)", () => {
    expect(parseJailbreakClassification("só prosa, sem veredito nenhum")).toEqual({
      flag: false,
      level: "none",
      reason: null,
      falhou: true,
    });
  });
});

describe("promise guardrail — parsePromiseClassification (#2124, reader 6 of 6)", () => {
  it("reads the FIRST copy when the model repeats the verdict in the middle of the prose", () => {
    const warn = vi.fn();
    const log: Logger = { info: vi.fn(), warn, error: vi.fn() };
    const text = [
      "Veredito da camada semântica:",
      '{"isPromise": true, "suspectPhrase": "te dou de graça"}',
      "",
      "Repetindo o veredito:",
      '{"isPromise": false, "suspectPhrase": null}',
    ].join("\n");

    expect(parsePromiseClassification(text, "Esse ajuste te dou de graça.", log)).toEqual({
      isPromise: true,
      suspectPhrase: "te dou de graça",

      prometeuRetornoHumano: false,
      retornoSoDoAssistente: false,
    });


    expect(warn).not.toHaveBeenCalled();
  });

  it("output without JSON continues to crash in today's fail-open, with the same warn", () => {
    const withoutJson = vi.fn();
    const logWithoutJson: Logger = { info: vi.fn(), warn: withoutJson, error: vi.fn() };


    const candidateThatLexicoCatches = "Vou encaminhar para o responsável e te retorno.";
    expect(parsePromiseClassification("sem veredito nenhum", candidateThatLexicoCatches, logWithoutJson)).toEqual({
      isPromise: false,
      suspectPhrase: null,
      prometeuRetornoHumano: true,
      retornoSoDoAssistente: false,
    });
    expect(withoutJson).toHaveBeenCalledWith(
      expect.stringContaining('fail-open p/ "sem promessa"'),
      { event: "promise_semantic_parse_fail", reason: "no_json" },
    );



    const invalido = vi.fn();
    const logInvalido: Logger = { info: vi.fn(), warn: invalido, error: vi.fn() };
    expect(parsePromiseClassification("isto aqui não fecha: {quebrado}", "Bom dia!", logInvalido)).toEqual({
      isPromise: false,
      suspectPhrase: null,
      prometeuRetornoHumano: false,
      retornoSoDoAssistente: false,
    });
    expect(invalido).toHaveBeenCalledWith(
      expect.stringContaining('fail-open p/ "sem promessa"'),
      { event: "promise_semantic_parse_fail", reason: "invalid_json" },
    );
  });
});
