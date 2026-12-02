import { describe, expect, it } from "vitest";

import { camposDoUploadDeTemplateSchema, createTemplateSchema, updateTemplateSchema } from "@/lib/schemas/templates";

describe("createTemplateSchema", () => {
  it("accepts personal valid template", () => {
    const r = createTemplateSchema.safeParse({ title: "Saudação", body: "Oi {{primeiro_nome}}!" });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.shared).toBe(false);
  });
  it("accepts shared + shortcut", () => {
    const r = createTemplateSchema.safeParse({ title: "Fechamento", body: "Fechado!", shortcut: "fech", shared: true });
    expect(r.success).toBe(true);
  });
  it("accepts empty body: this is how the AUDIO resource is born (#2833)", () => {
    const r = createTemplateSchema.safeParse({ title: "Áudio preço", body: "" });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.body).toBe("");
  });
  it("reject empty title", () => {
    expect(createTemplateSchema.safeParse({ title: "", body: "x" }).success).toBe(false);
  });
  it("rejeita body gigante (>4096)", () => {
    expect(createTemplateSchema.safeParse({ title: "x", body: "a".repeat(5000) }).success).toBe(false);
  });
});

describe("expected snapshot of the media list", () => {
  const media = {
    storage_path: "11111111-1111-4111-8111-111111111111/templates/22222222-2222-4222-8222-222222222222/33333333-3333-4333-8333-333333333333.ogg",
    media_mime: "audio/ogg", media_size_bytes: 42,
    nome_original: 'Áudio "apresentação" + 10% \\ reserva.ogg',
  };

  it("preserves the full JSON, including characters and metadata that are not upload targets", () => {
    const r = updateTemplateSchema.parse({ title: "Title", midias_esperadas: [media] });
    expect(r.midias_esperadas).toEqual([media]);
  });

  it("[] is a valid precondition; null is not a list", () => {
    expect(camposDoUploadDeTemplateSchema.safeParse({ midias_esperadas: [] }).success).toBe(true);
    expect(camposDoUploadDeTemplateSchema.safeParse({ midias_esperadas: null }).success).toBe(false);
    expect(updateTemplateSchema.safeParse({ title: "Title", midias_esperadas: null }).success).toBe(false);
  });

  it("snapshot alone is not a mutation", () => {
    expect(updateTemplateSchema.safeParse({ midias_esperadas: [] }).success).toBe(false);
  });
});
