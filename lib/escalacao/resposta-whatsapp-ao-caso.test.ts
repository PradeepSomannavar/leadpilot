import { describe, expect, it } from "vitest";

import { parseComandoDeRespostaDoSuporte } from "./resposta-whatsapp-ao-caso";

const CASE = "02920000-5555-4000-8000-000000000001";

describe("parseComandoDeRespostaDoSuporte", () => {
  it("reads a decision addressed to the exact case", () => {
    expect(parseComandoDeRespostaDoSuporte(`RESPONDER ${CASE} A escola confirmou o tamanho G.`)).toEqual({
      caseId: CASE,
      action: "resolved",
      body: "A escola confirmou o tamanho G.",
    });
  });

  it("reads a request for AI to ask the customer", () => {
    expect(parseComandoDeRespostaDoSuporte(`perguntar ${CASE} Pergunte qual escola ele frequenta.`)).toEqual({
      caseId: CASE,
      action: "need_lead_info",
      body: "Pergunte qual escola ele frequenta.",
    });
  });

  it.each([
    "A escola tem tamanho G.",
    `RESPONDER ${CASE} `,
    `RESPONDER ${CASE} ${"a".repeat(4001)}`,
    "RESPONDER nao-e-uuid diga sim",
  ])("rejects missing or malformed commands: %s", (text) => {
    expect(parseComandoDeRespostaDoSuporte(text)).toBeNull();
  });
});


it("correlates updated commands without including markers in human decisions", () => {
  const caseId="11111111-1111-4111-8111-111111111111", updateEventId="22222222-2222-4222-8222-222222222222";
  expect(parseComandoDeRespostaDoSuporte(`RESPONDER ${caseId} ATUALIZACAO ${updateEventId} Autorizado neste pedido`)).toEqual({caseId,action:"resolved",body:"Autorizado neste pedido",updateEventId});
  expect(parseComandoDeRespostaDoSuporte(`PERGUNTAR ${caseId} ATUALIZACAO inválido Qual opção?`)).toBeNull();
});
