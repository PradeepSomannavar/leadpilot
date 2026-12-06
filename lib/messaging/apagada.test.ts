import { describe, expect, it } from "vitest";

import { deletedMessageMarker, deletedMessageTextAppearsInInbox } from "./apagada";

describe("na Inbox, o texto da apagada aparece?", () => {
  it("apagada pelo CONTATO: não aparece — é o que ele pediu para tirar do ar", () => {
    expect(deletedMessageTextAppearsInInbox("inbound")).toBe(false);
  });

  it("apagada pelo ATENDENTE: aparece — o gerente segue vendo o que foi mandado", () => {
    expect(deletedMessageTextAppearsInInbox("outbound")).toBe(true);
  });
});

describe("o marcador da bolha diz QUEM apagou", () => {
  it("recebida é o contato; enviada é a equipe", () => {
    expect(deletedMessageMarker("inbound")).toBe("This message was deleted by the contact");
    expect(deletedMessageMarker("outbound")).toBe("This message was deleted by the agent");
  });
});
