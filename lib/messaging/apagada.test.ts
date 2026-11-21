import { describe, expect, it } from "vitest";

import { marcadorDaApagada, textoDaApagadaApareceNaInbox } from "./apagada";

describe("na Inbox, o texto da apagada aparece?", () => {
  it("apagada pelo CONTATO: não aparece — é o que ele pediu para tirar do ar", () => {
    expect(textoDaApagadaApareceNaInbox("inbound")).toBe(false);
  });

  it("apagada pelo ATENDENTE: aparece — o gerente segue vendo o que foi mandado", () => {
    expect(textoDaApagadaApareceNaInbox("outbound")).toBe(true);
  });
});

describe("o marcador da bolha diz QUEM apagou", () => {
  it("recebida é o contato; enviada é a equipe", () => {
    expect(marcadorDaApagada("inbound")).toBe("This message was deleted by the contact");
    expect(marcadorDaApagada("outbound")).toBe("This message was deleted by the agent");
  });
});
