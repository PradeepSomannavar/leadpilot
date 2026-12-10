import { describe, expect, it } from "vitest";

import {
  OPT_OUT_WORDS,
  isLikelyOptOut,
  isOptOutRequest,
} from "@/lib/opt-out/detection";


describe("#4579 — before: the phrases that recorded `is_blocked` upon ingestion", () => {
  it("`cancelar` alone is not output word — it is menu response", () => {

    for (const text of ["cancelar", "Cancelar.", "CANCELAR", "Cancelar \u{1F44D}"]) {
      expect(isOptOutRequest(text), text).toBe(false);

      expect(isLikelyOptOut(text), text).toBe(false);
    }
    expect(OPT_OUT_WORDS.has("cancelar")).toBe(false);
  });

  it("`cancelar a inscrição` NO object only climbs — does not block", () => {

    for (const text of [
      "quero cancelar a inscrição",
      "posso cancelar a inscrição e voltar depois?",
      "gostaria de cancelar a inscrição do concurso",
    ]) {
      expect(isOptOutRequest(text), text).toBe(false);
      expect(isLikelyOptOut(text), text).toBe(true);
    }
  });

  it("`cancelar a inscrição` COM communication object keeps blocking", () => {


    for (const text of [
      "quero cancelar a inscrição das mensagens",
      "cancelar a inscrição da newsletter",
      "cancelar a inscrição dos avisos",
    ]) {
      expect(isOptOutRequest(text), text).toBe(true);
    }
  });

  it("`não quero receber o boleto` is a payment method — do not unsubscribe", () => {

    for (const text of [
      "não quero receber o boleto",
      "nao quero receber boleto, prefiro cartão",
      "não quero receber mais o boleto",
      "não quero receber o pix",
      "não quero receber o material do curso",
    ]) {
      expect(isOptOutRequest(text), text).toBe(false);
      expect(isLikelyOptOut(text), text).toBe(false);
    }
  });
});

describe("#4579 — negative control: sales order does not unsubscribe", () => {
  it("`quero cancelar o pedido anterior` does not unsubscribe anyone", () => {
    expect(isOptOutRequest("quero cancelar o pedido anterior")).toBe(false);
    expect(isLikelyOptOut("quero cancelar o pedido anterior")).toBe(false);
  });

  it("the other purchase phrases from the same corpus also do not", () => {
    for (const text of [
      "quero cancelar o pedido",
      "posso cancelar a consulta de amanhã?",
      "confirmar, remarcar ou cancelar?",
      "cancelar minha inscrição no curso",
      "quero trocar a forma de pagamento do boleto",
    ]) {
      expect(isOptOutRequest(text), text).toBe(false);
      expect(isLikelyOptOut(text), text).toBe(false);
    }
  });
});


describe("#4579 — the real exit request continues to block", () => {
  it("footer output words and object sentences", () => {
    for (const text of [
      "parar",
      "PARAR",
      "sair",
      "stop",
      "descadastrar",
      "não quero receber mais nada",
      "não quero receber mensagens",
      "não quero receber propaganda",
      "não quero mais receber nada de vocês",
      "não quero receber ligação, só whatsapp",
      "não quero receber mais envios",
      "não quero receber os envios de vocês",
      "não quero mais receber os envios",
      "não quero receber material promocional",
      "não quero receber material de propaganda",
      "não quero receber kit promocional",
    ]) {
      if (text === "não quero receber ligação, só whatsapp") {

        expect(isOptOutRequest(text), text).toBe(false);
        continue;
      }
      expect(isOptOutRequest(text), text).toBe(true);
    }
  });
});
