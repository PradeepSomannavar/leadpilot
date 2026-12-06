import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { NOTIFY_KINDS } from "./kinds";
import { messageNoticeBody, buildInboundPayload, truncate } from "./push_payload";

describe("push_payload", () => {
  it("trunca corpo longo", () => {
    expect(truncate("a".repeat(141)).endsWith("…")).toBe(true);
    expect(truncate("oi").length).toBe(2);
  });

  it("monta título com marca e href da conversa", () => {
    const p = buildInboundPayload({
      brand: "Clínica",
      conversationId: "c1",
      preview: "olá",
    });
    expect(p.title).toBe("New message");
    expect(p.href).toBe("/app/inbox?id=c1");
    expect(p.tag).toBe(`${NOTIFY_KINDS.message_inbound.tagPrefix}:c1`);
    expect(p.body).toBe("olá");
  });

  it("usa o nome do contato no título quando informado", () => {
    const p = buildInboundPayload({
      brand: "Clínica",
      conversationId: "c1",
      preview: "olá",
      contactName: "Maria",
    });
    expect(p.title).toBe("Maria");
  });

  it("as tags do push saem do prefixo de kinds.ts, nunca de literal", () => {
    for (const file of ["push_payload.ts", "push.handler.ts"]) {
      const source = readFileSync(`lib/notifications/${file}`, "utf8");
      expect(source, file).not.toMatch(/tag:\s*`(msg|mention|lead-(assigned|won|lost)):/);
      expect(source, file).not.toMatch(/`msg:\$\{/);
    }
  });

  it("repassa o corpo sem prévia declarado pelo produtor", () => {
    const p = buildInboundPayload({ brand: "x", conversationId: "c1", preview: "olá", corpoSemPrevia: "New message" });
    expect(p.corpoSemPrevia).toBe("New message");
  });
});

describe("corpoDoAvisoDeMensagem", () => {
  it("texto: a prévia truncada no corpo e 'Nova mensagem' sem prévia", () => {
    expect(messageNoticeBody("text", "  olá  ")).toEqual({ body: "olá", corpoSemPrevia: "New message" });
    expect(messageNoticeBody("text", "a".repeat(200)).body.endsWith("…")).toBe(true);
  });

  it("texto vazio vira 'Nova mensagem'", () => {
    expect(messageNoticeBody("text", "   ")).toEqual({ body: "New message", corpoSemPrevia: "New message" });
    expect(messageNoticeBody("text", null).body).toBe("New message");
  });

  it.each([
    ["audio", "Audio"],
    ["image", "Image"],
    ["video", "Video"],
    ["document", "Document"],
    ["sticker", "Sticker"],
    ["location", "Shared location"],
    ["contact", "Contact"],
  ])("%s diz o tipo nos dois campos, nunca 'Mídia' nem a legenda", (type, label) => {
    expect(messageNoticeBody(type, "legenda da foto")).toEqual({ body: label, corpoSemPrevia: label });
  });

  it.each(["template", "desconhecido"])("%s vira 'Nova mensagem'", (type) => {
    expect(messageNoticeBody(type, "x")).toEqual({ body: "New message", corpoSemPrevia: "New message" });
  });
});
