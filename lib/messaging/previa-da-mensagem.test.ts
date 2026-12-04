import { describe, expect, it } from "vitest";

import { previaDaMensagem, ROTULO_DO_TIPO } from "@/lib/messaging/previa-da-mensagem";

describe("previaDaMensagem — prévia dos tipos sem corpo (#2742)", () => {
  it("todo tipo com rótulo mapeado devolve o rótulo, e nunca o literal em inglês", () => {
    for (const [type, label] of Object.entries(ROTULO_DO_TIPO)) {
      const preview = previaDaMensagem(null, type);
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
      expect(Object.prototype.hasOwnProperty.call(ROTULO_DO_TIPO, type), type).toBe(true);
    }
  });


  it("texto sem corpo é vazio (a lista põe 'Sem mensagens'), não um rótulo", () => {
    expect(previaDaMensagem(null, "text")).toBe("");
    expect(previaDaMensagem(undefined, "text")).toBe("");
  });

  it("tipo desconhecido não vira vazio nem quebra: devolve o token entre colchetes", () => {
    const preview = previaDaMensagem(null, "canal_novo_qualquer");
    expect(preview).toBe("[canal_novo_qualquer]");
    expect(preview.length).toBeGreaterThan(0);
  });

  it("corpo tem precedência sobre o tipo: legenda de mídia continua sendo o corpo", () => {
    expect(previaDaMensagem("olha essa foto", "image")).toBe("olha essa foto");
    expect(previaDaMensagem("segue o arquivo", "document")).toBe("segue o arquivo");
  });

  it("vCard com nome legível vira 'Contato: <nome>'; ilegível cai no rótulo, nunca no cartão cru", () => {
    const card = "BEGIN:VCARD\nVERSION:3.0\nFN:Maria Silva\nEND:VCARD";
    expect(previaDaMensagem(card, "contact")).toBe("Contato: Maria Silva");
    const unreadable = "BEGIN:VCARD\nVERSION:3.0\nEND:VCARD";
    const preview = previaDaMensagem(unreadable, "contact");
    expect(preview).toBe("Contact");
    expect(preview).not.toContain("BEGIN:VCARD");
  });

  it("o teto da coluna continua valendo (280)", () => {
    expect(previaDaMensagem("x".repeat(400), "text")).toBe("x".repeat(280));
  });
});
