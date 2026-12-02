import { describe, expect, it } from "vitest";

import { detectHumanPromise } from "@/lib/agent-engine/guardrails/human-promise";


const PROMISES: readonly string[] = [
  "vou verificar com a equipe",
  "nosso time vai resolver isso",
  "assim que liberarem eu te aviso",
  "vou acionar o responsável",
  "vou encaminhar pro setor responsável",
  "deixa eu falar com o pessoal do suporte",
  "vou passar pro nosso time técnico",
  "um responsável vai te retornar",
  "vou pedir pra equipe liberar",
  "isso quem resolve é o nosso time",
  "já passo o número do pedido para eles resolverem junto com a reativação",
  "sua solicitação sobre garantia está em análise pela equipe responsável",
  "isso está em análise pela nossa equipe",
  "seu caso ficou em análise com o responsável",
];


const NON_PROMISES: readonly string[] = [
  "vou te enviar o link",
  "vou confirmar o valor pra você",
  "deixa eu ver aqui rapidinho",
  "vou preparar seu orçamento",
  "já te mando o boleto",
  "vou verificar seu pedido no sistema",
  "nossa equipe está sempre à disposição",
  "vou anotar aqui",

  "vou passar o recado pra eles mais tarde",

  "sua análise de sangue está pronta",


  "o produto está em análise técnica interna, sem previsão",
];

describe("detectHumanPromise — calibration (spec 15 §10.2)", () => {
  it.each(PROMISES)("DETECTS human promise: %s", (body) => {
    expect(detectHumanPromise(body)).toBe(true);
  });

  it.each(NON_PROMISES)("DOES NOT detect (legitimate speech): %s", (body) => {
    expect(detectHumanPromise(body)).toBe(false);
  });

  it("the box and accent are robust (normalizes before getting married)", () => {
    expect(detectHumanPromise("VOU VERIFICAR COM A EQUIPE")).toBe(true);
    expect(detectHumanPromise("vou acionar o RESPONSAVEL")).toBe(true);
  });

  it("no-op on empty string", () => {
    expect(detectHumanPromise("")).toBe(false);
  });
});

describe("detectHumanPromise — extraHumanNames (tenant first name)", () => {
  const HANDOFF_KEYWORDS = ["falar com humano", "atendente", "pessoa real", "fulano", "gerente"];

  it("WITHOUT extraHumanNames, 'I will confirm with So and So' is NOT detected (the defect measured)", () => {
    expect(detectHumanPromise("vou confirmar com o Fulano a disponibilidade de segunda")).toBe(false);
  });

  it("WITH extraHumanNames (tenant handoff_keywords), the same phrase is detected", () => {
    expect(
      detectHumanPromise("vou confirmar com o Fulano a disponibilidade de segunda", HANDOFF_KEYWORDS),
    ).toBe(true);
  });

  it("covers the real variants of the incident: 'I'll check with so-and-so' and 'forward to so-and-so'", () => {
    expect(detectHumanPromise("vou verificar com o Fulano e te retorno", HANDOFF_KEYWORDS)).toBe(true);
    expect(detectHumanPromise("vou encaminhar essa questão ao Fulano", HANDOFF_KEYWORDS)).toBe(true);
  });

  it("the box is robust and the accent on the name is extra too", () => {
    expect(detectHumanPromise("vou falar com o FULANO", HANDOFF_KEYWORDS)).toBe(true);
  });

  it("compound words from handoff_keywords ('talk to human', 'real person') do not break the regex assembly", () => {


    expect(() => detectHumanPromise("qualquer coisa", HANDOFF_KEYWORDS)).not.toThrow();
  });

  it("position already covered by TARGET_WORDS ('manager', 'attendant') does not duplicate the target or change the default result", () => {
    expect(detectHumanPromise("vou verificar com o gerente", HANDOFF_KEYWORDS)).toBe(true);
    expect(detectHumanPromise("vou verificar com o gerente")).toBe(true);
  });

  it("Empty or missing extraHumanNames exactly preserves the previous behavior", () => {
    expect(detectHumanPromise("vou verificar com a equipe", [])).toBe(true);
    expect(detectHumanPromise("vou confirmar o valor pra você", [])).toBe(false);
  });

  it("extra name does not turn into a false positive in text that only MENTIONS the name without promising anything", () => {
    expect(detectHumanPromise("o Fulano é o nosso gerente de oficina", HANDOFF_KEYWORDS)).toBe(false);
  });
});


describe("consent to transfer is not an executed operation", () => {
  it.each([
    "Você quer que eu te transfira para a equipe verificar?",
    "Posso falar com o responsável para você?",
    "Gostaria de ser encaminhado para o setor?",
    "Quer que eu verifique com a equipe?",
  ])("does not require case before accepting: %s", (body) => {
    expect(detectHumanPromise(body)).toBe(false);
  });
  it.each([
    "Entendi! Quer que eu encaminhe para a equipe verificar?",
    "Certo! Quer que eu fale com o responsável sobre isso?",
    "Ok! Quer que eu chame alguém do time para te ajudar?",
  ])("opening + consent question continues without requiring case: %s", (body) => {
    expect(detectHumanPromise(body)).toBe(false);
  });
  it.each([
    "Já transferi para a equipe. Você quer continuar?",
    "Vou encaminhar para o setor. Você quer?",
    "Quer que eu te transfira? Nossa equipe vai retornar hoje.",
    "Você quer falar com a equipe que já acabei de chamar?",
  ])("preserves independent promise: %s", (body) => {
    expect(detectHumanPromise(body)).toBe(true);
  });
  it("What remains outside the question continues to be analyzed (#3725)", () => {
    expect(detectHumanPromise("Já acionei o time. Quer que eu encaminhe para a equipe?")).toBe(true);
    expect(detectHumanPromise("Entendi! Já encaminhei para a equipe, tudo bem?")).toBe(true);

    expect(detectHumanPromise("Entendi! Vou anotar aqui. Quer que eu encaminhe para a equipe?")).toBe(true);
    expect(detectHumanPromise("Pode deixar. Quer que eu chame o responsável?")).toBe(true);
  });
});
