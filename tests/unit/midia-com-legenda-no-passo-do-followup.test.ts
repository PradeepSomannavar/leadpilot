import { describe, expect, it } from "vitest";

import { corpoDoEnvio } from "@/lib/agent-engine/edge/crm/send-message";
import { actionConfigSchema } from "@/lib/followup/graph-schema";
import { classificarMidiaComLegenda } from "@/lib/messaging/media/midia-com-legenda";

describe("classifyMidiaComLegenda — image, video, audio and document", () => {
  it("accepts what Inbox accepts as an image", () => {
    expect(classificarMidiaComLegenda("https://cdn.exemplo/a.jpg")).toEqual({
      ok: true,
      type: "image",
      mime: "image/jpeg",
    });
    expect(classificarMidiaComLegenda("https://cdn.exemplo/a.jpeg")).toMatchObject({ type: "image" });
    expect(classificarMidiaComLegenda("https://cdn.exemplo/a.PNG")).toMatchObject({ type: "image", mime: "image/png" });
    expect(classificarMidiaComLegenda("https://cdn.exemplo/a.webp")).toMatchObject({ type: "image" });
    expect(classificarMidiaComLegenda("https://cdn.exemplo/a.gif")).toMatchObject({ type: "image" });
  });

  it("accepts PDF — and classifies it as `document`, which is the type the handler expects", () => {
    expect(classificarMidiaComLegenda("https://cdn.exemplo/contrato.pdf")).toEqual({
      ok: true,
      type: "document",
      mime: "application/pdf",
    });
  });

  it("the declared MIME wins the extension", () => {


    expect(classificarMidiaComLegenda("https://cdn.exemplo/a.jpg", "application/pdf")).toEqual({
      ok: true,
      type: "document",
      mime: "application/pdf",
    });
    expect(classificarMidiaComLegenda("https://cdn.exemplo/a.pdf", "image/png")).toMatchObject({ type: "image" });
  });

  it("accepts document that is NOT PDF — spreadsheet, docx, zip and csv come out as `document`", () => {
    for (const url of [
      "https://cdn.exemplo/custos.xlsx",
      "https://cdn.exemplo/contrato.docx",
      "https://cdn.exemplo/pacote.zip",
      "https://cdn.exemplo/dados.csv",
    ]) {
      expect(classificarMidiaComLegenda(url), url).toMatchObject({ ok: true, type: "document" });
    }
  });

  it("refuses what is not identifiable media: no extension, unknown extension, invalid URL", () => {


    for (const url of [
      "https://cdn.exemplo/arquivo",
      "https://cdn.exemplo/relatorio.qzx",
      "nao-e-url",
      "https://cdn.exemplo/",
    ]) {
      expect(classificarMidiaComLegenda(url).ok, url).toBe(false);
    }
  });

  it("query string and anchor do not hide the extension", () => {
    expect(classificarMidiaComLegenda("https://cdn.exemplo/oferta.png?v=3")).toMatchObject({ type: "image" });
    expect(classificarMidiaComLegenda("https://cdn.exemplo/oferta.pdf#pagina=2")).toMatchObject({ type: "document" });
  });
});

describe("actionConfigSchema (`text` mode) — `media_url` optional", () => {
  it("without `media_url` it remains valid: this is what is published today", () => {
    const r = actionConfigSchema.safeParse({ mode: "text", body: "Oi! Tudo bem?" });
    expect(r.success).toBe(true);
  });

  it("with `media_url` of image or PDF, accept", () => {
    for (const average_url of ["https://cdn.exemplo/a.png", "https://cdn.exemplo/a.pdf"]) {
      const r = actionConfigSchema.safeParse({ mode: "text", body: "Olha isso.", media_url: average_url });
      expect(r.success, average_url).toBe(true);
    }
  });

  it("refuses `media_url` that is not a URL — the screen does not record garbage that the runtime discards", () => {
    const r = actionConfigSchema.safeParse({ mode: "text", body: "Olha isso.", media_url: "caminho/relativo.png" });
    expect(r.success).toBe(false);
  });

  it("`strictObject`: `media_url` in `ai_message` mode is refused, not ignored", () => {


    const r = actionConfigSchema.safeParse({
      mode: "ai_message",
      prompt_hint: "Fale do catálogo.",
      media_url: "https://cdn.exemplo/a.png",
    });
    expect(r.success).toBe(false);
  });
});

describe("sendbody — the step media arrives at the handler as MEDIA, not as text", () => {
  const base = {
    tenantId: "aaaaaaaa-0000-4000-8000-000000000001",
    leadId: "lead",
    jobId: "job",
    seq: 1,
    conversationId: "cccccccc-0000-4000-8000-000000000001",
  };

  it("image url: `type: image` + `media_url` + mime, and the caption in the body", () => {
    expect(
      corpoDoEnvio(
        { ...base, body: "legenda", media: { url: "https://cdn.exemplo/a.png", mime: "image/png", type: "image" } },
        "k",
      ),
    ).toEqual({
      conversation_id: base.conversationId,
      type: "image",
      media_url: "https://cdn.exemplo/a.png",
      media_mime: "image/png",
      body: "legenda",
      metadata: { idempotency_key: "k" },
    });
  });

  it("PDF url: `type: document` — the type is decided, it is not always `image`", () => {
    expect(
      corpoDoEnvio(
        { ...base, body: "segue", media: { url: "https://cdn.exemplo/a.pdf", mime: "application/pdf", type: "document" } },
        "k",
      ),
    ).toMatchObject({ type: "document", media_url: "https://cdn.exemplo/a.pdf", media_mime: "application/pdf" });
  });

  it("private audio of the presentation keeps the type and does not become an image", () => {
    const body = corpoDoEnvio({ ...base, body: "", media: {
      kind: "audio", storagePath: "org/conversa/catalogo-apresentacao.ogg", mime: "audio/ogg;codecs=opus",
    } }, "audio-k");
    expect(body).toEqual({
      conversation_id: base.conversationId,
      type: "audio", media_storage_path: "org/conversa/catalogo-apresentacao.ogg",
      media_mime: "audio/ogg;codecs=opus", metadata: { idempotency_key: "audio-k" },
    });
  });

  it("the OLD Storage path (catalogue photo) remains identical", () => {
    expect(
      corpoDoEnvio({ ...base, body: "legenda", media: { storagePath: "p.jpg", mime: "image/jpeg" } }, "k"),
    ).toMatchObject({ type: "image", media_storage_path: "p.jpg", media_mime: "image/jpeg" });
  });
});
