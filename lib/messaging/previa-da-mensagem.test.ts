import { describe, expect, it } from "vitest";

import { messagePreview, TYPE_LABEL } from "@/lib/messaging/previa-da-mensagem";

describe("previaDaMensagem — prévia dos tipos sem corpo (#2742)", () => {
  it("todo tipo com rótulo mapeado devolve o rótulo, e nunca o literal em inglês", () => {
    for (const [type, label] of Object.entries(TYPE_LABEL)) {
      const preview = messagePreview(null, type);
      expect(preview, `prévia de "${type}"`).toBe(label);
      expect(preview).not.toContain("[");
    }
  });

  it("cobre os tipos que a ingestão pode gravar sem corpo", () => {
    for (const type of [
      "image",
      "audio",
      "video",
      "document",
      "sticker",
      "location",
      "contact",
      "reaction",
    ]) {
      expect(Object.prototype.hasOwnProperty.call(TYPE_LABEL, type), type).toBe(true);
    }
  });


  it("texto sem corpo é vazio (a lista põe 'Sem mensagens'), não um rótulo", () => {
    expect(messagePreview(null, "text")).toBe("");
    expect(messagePreview(undefined, "text")).toBe("");
  });

  it("tipo desconhecido não vira vazio nem quebra: devolve o token entre colchetes", () => {
    const preview = messagePreview(null, "canal_novo_qualquer");
    expect(preview).toBe("[canal_novo_qualquer]");
    expect(preview.length).toBeGreaterThan(0);
  });

  it("corpo tem precedência sobre o tipo: legenda de mídia continua sendo o corpo", () => {
    expect(messagePreview("olha essa foto", "image")).toBe("olha essa foto");
    expect(messagePreview("segue o arquivo", "document")).toBe("segue o arquivo");
  });

  it("vCard com nome legível vira 'Contato: <nome>'; ilegível cai no rótulo, nunca no cartão cru", () => {
    const card = "BEGIN:VCARD\nVERSION:3.0\nFN:Maria Silva\nEND:VCARD";
    expect(messagePreview(card, "contact")).toBe("Contato: Maria Silva");
    const unreadable = "BEGIN:VCARD\nVERSION:3.0\nEND:VCARD";
    const preview = messagePreview(unreadable, "contact");
    expect(preview).toBe("Contact");
    expect(preview).not.toContain("BEGIN:VCARD");
  });

  it("o teto da coluna continua valendo (280)", () => {
    expect(messagePreview("x".repeat(400), "text")).toBe("x".repeat(280));
  });
});
