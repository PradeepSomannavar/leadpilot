import { describe, expect, it } from "vitest";

import { parseIntentVerdict } from "@/lib/agent-engine/agent/intent-classifier";
import type { RouterMember } from "@/lib/agent-engine/agent/router-config";
import { extractJsonFromText } from "@/lib/agent-engine/texto/extrair-json-do-texto";

const MEMBERS: RouterMember[] = [
  { intentName: "vendas", intentDescription: "quer comprar", agentId: "a-1", examples: [] },
  { intentName: "suporte", intentDescription: "precisa de ajuda", agentId: "a-2", examples: [] },
];

describe("extractJsonFromTexto — tolerates the shapes that OpenRouter models produce", () => {
  it("parse clean JSON (object)", () => {
    expect(extractJsonFromText('{"intent":"vendas","confidence":0.9}')).toEqual({
      intent: "vendas",
      confidence: 0.9,
    });
  });

  it("parseia JSON limpo (array)", () => {
    expect(extractJsonFromText('[1,2,{"a":3}]')).toEqual([1, 2, { a: 3 }]);
  });

  it("ignores about markdown code", () => {
    const text = '```json\n{"intent":"vendas","confidence":0.9}\n```';
    expect(extractJsonFromText(text)).toEqual({ intent: "vendas", confidence: 0.9 });
  });

  it("finds the object in the MIDDLE of prose", () => {
    const text = 'Vou responder: {"intent":"vendas","confidence":0.9}. Até já!';
    expect(extractJsonFromText(text)).toEqual({ intent: "vendas", confidence: 0.9 });
  });

  it("with REPETITION returns the FIRST valid object (the old slice took both)", () => {
    const repeated =
      '{"intent":"suporte","confidence":0.8}{"intent":"suporte","confidence":0.8}';
    expect(extractJsonFromText(repeated)).toEqual({ intent: "suporte", confidence: 0.8 });
  });

  it("keeps keys and variable keys within STRINGS balanced (PII does not drop the block)", () => {


    const text = 'Anotou: {"a":"x } y","b":true} e fim.';
    expect(extractJsonFromText(text)).toEqual({ a: "x } y", b: true });
  });

  it("walks by object/array nesting", () => {
    const text = 'resposta {"a":[{"b":1},{"c":2}]} ok';
    expect(extractJsonFromText(text)).toEqual({ a: [{ b: 1 }, { c: 2 }] });
  });

  it("returns null when there is no JSON", () => {
    expect(extractJsonFromText("só prosa, sem chaves")).toBeNull();
  });

  it("returns null when the only block is invalid JSON", () => {
    expect(extractJsonFromText("{não é json válido")).toBeNull();
  });



  it("a `[` without closure in the prose before the object does not end the search", () => {
    const text = 'Resposta [ver abaixo: {"intent":"vendas","confidence":0.9}';
    expect(extractJsonFromText(text)).toEqual({ intent: "vendas", confidence: 0.9 });
  });

  it("a quote `[1]` before the object does not become the answer", () => {
    const text = 'Conforme [1], {"intent":"vendas","confidence":0.9}';
    expect(extractJsonFromText(text)).toEqual({ intent: "vendas", confidence: 0.9 });
  });

  it("Loose quotation marks inside `[...]` in prose do not hide the object", () => {
    const text = 'Tela [5" polegadas] {"intent":"vendas","confidence":0.9}';
    expect(extractJsonFromText(text)).toEqual({ intent: "vendas", confidence: 0.9 });
  });

  it("backticks WITHIN a JSON string are preserved (the client digest is not rewritten)", () => {
    const text = '{"resumo":"cliente mandou ```codigo``` aqui"}';
    expect(extractJsonFromText(text)).toEqual({ resumo: "cliente mandou ```codigo``` aqui" });
  });

  it("Truncated JSON with an already closed internal object returns null, not the internal object", () => {
    const text =
      '{"commitments":["enviar proposta"],"objections":[],"next_action":"aguardar","rolling_summary":"resumo","declaracao":{"nada_a_declarar":true}';
    expect(extractJsonFromText(text)).toBeNull();
  });

  it("broken copy followed by good copy returns null, never the `declaracao` of the broken copy", () => {
    const text =
      '{"commitments":["a"],"declaracao":{"nada_a_declarar":true},"rolling_summ{"commitments":["b"],"objections":[],"next_action":null,"rolling_summary":"ok","declaracao":{"nada_a_declarar":true}}';
    expect(extractJsonFromText(text)).toBeNull();
  });
});

describe("parseIntentVerdict — the owner's gate (agent helper survives OpenRouter output)", () => {
  it("sorts with output with about code", () => {
    expect(parseIntentVerdict('```json\n{"intent":"vendas","confidence":0.9}\n```', MEMBERS)).toEqual({
      intentName: "vendas",
      confidence: 0.9,
    });
  });

  it("classifies with REPEATED output (the 'repeated text' case of the issue)", () => {
    const repeated = '{"intent":"suporte","confidence":0.7}{"intent":"suporte","confidence":0.7}';
    expect(parseIntentVerdict(repeated, MEMBERS)).toEqual({
      intentName: "suporte",
      confidence: 0.7,
    });
  });

  it("does not classify unknown intent (does not route to id that parse invented)", () => {
    expect(parseIntentVerdict('{"intent":"furar-fila","confidence":0.9}', MEMBERS)).toEqual({
      intentName: null,
      confidence: 0,
      falhou: true,
    });
  });
});