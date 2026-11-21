import { describe, expect, it } from "vitest";

import {
  PALAVRAS_DE_OPT_OUT,
  ehOptOutProvavel,
  ehPedidoDeOptOut,
} from "@/lib/opt-out/deteccao";

/** As dez frases que bloqueavam na `main`, medidas com as funções reais. */
describe("#4579 — antes: as frases que gravavam `is_blocked` na ingestão", () => {
  it("`cancelar` sozinho não é palavra de saída — é resposta de menu", () => {
    // Antes: `bloqueia=true` (estava em `PALAVRAS_DE_OPT_OUT`).
    for (const texto of ["cancelar", "Cancelar.", "CANCELAR", "Cancelar \u{1F44D}"]) {
      expect(ehPedidoDeOptOut(texto), texto).toBe(false);
      // Não escala: o ambíguo calaria a IA com uma promessa que ninguém pediu.
      expect(ehOptOutProvavel(texto), texto).toBe(false);
    }
    expect(PALAVRAS_DE_OPT_OUT.has("cancelar")).toBe(false);
  });

  it("`cancelar a inscrição` SEM objeto só escala — não bloqueia", () => {
    // Antes: `bloqueia=true` (estava em `FRASES_DE_OPT_OUT`).
    for (const texto of [
      "quero cancelar a inscrição",
      "posso cancelar a inscrição e voltar depois?",
      "gostaria de cancelar a inscrição do concurso",
    ]) {
      expect(ehPedidoDeOptOut(texto), texto).toBe(false);
      expect(ehOptOutProvavel(texto), texto).toBe(true);
    }
  });

  it("`cancelar a inscrição` COM objeto de comunicação continua bloqueando", () => {
    // O outro lado: mover a forma sem objeto não pode afrouxar quem de fato
    // pediu para parar de receber.
    for (const texto of [
      "quero cancelar a inscrição das mensagens",
      "cancelar a inscrição da newsletter",
      "cancelar a inscrição dos avisos",
    ]) {
      expect(ehPedidoDeOptOut(texto), texto).toBe(true);
    }
  });

  it("`não quero receber o boleto` é forma de pagamento — não descadastro", () => {
    // Antes: `bloqueia=true` (o padrão só isentava ligação/chamada/telefone).
    for (const texto of [
      "não quero receber o boleto",
      "nao quero receber boleto, prefiro cartão",
      "não quero receber mais o boleto",
      "não quero receber o pix",
      "não quero receber o material do curso",
    ]) {
      expect(ehPedidoDeOptOut(texto), texto).toBe(false);
      expect(ehOptOutProvavel(texto), texto).toBe(false);
    }
  });
});

describe("#4579 — controle negativo: pedido de venda não descadastra", () => {
  it("`quero cancelar o pedido anterior` não descadastra ninguém", () => {
    expect(ehPedidoDeOptOut("quero cancelar o pedido anterior")).toBe(false);
    expect(ehOptOutProvavel("quero cancelar o pedido anterior")).toBe(false);
  });

  it("as outras frases de compra do mesmo corpus também não", () => {
    for (const texto of [
      "quero cancelar o pedido",
      "posso cancelar a consulta de amanhã?",
      "confirmar, remarcar ou cancelar?",
      "cancelar minha inscrição no curso",
      "quero trocar a forma de pagamento do boleto",
    ]) {
      expect(ehPedidoDeOptOut(texto), texto).toBe(false);
      expect(ehOptOutProvavel(texto), texto).toBe(false);
    }
  });
});

/** O lado que NÃO pode regredir: quem pede para sair continua saindo. */
describe("#4579 — o pedido de saída de verdade segue bloqueando", () => {
  it("as palavras de saída do rodapé e as frases com objeto", () => {
    for (const texto of [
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
      if (texto === "não quero receber ligação, só whatsapp") {
        // Troca de canal: quem diz isso QUER continuar no WhatsApp.
        expect(ehPedidoDeOptOut(texto), texto).toBe(false);
        continue;
      }
      expect(ehPedidoDeOptOut(texto), texto).toBe(true);
    }
  });
});
