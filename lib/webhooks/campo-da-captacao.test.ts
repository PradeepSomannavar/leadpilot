import { describe, it, expect } from "vitest";

import { customFieldSchema } from "@/lib/schemas/settings";
import {
  MAX_PIPELINE_FIELDS,
  REGISTRABLE_LEAD_CAPTURE_TYPES,
  registrableKey,
  withNewField,
  suggestedLabel,
  suggestedType,
} from "@/lib/webhooks/lead-capture-field";

describe("Registrable key", () => {
  it("Accepts typical form submissions", () => {
    for (const k of ["servico", "Phone", "campo_1", "idv"])
      expect(registrableKey(k)).toBe(true);
  });
  it("Rejects what customFieldSchema rejects instead of creating API-invalid definitions", () => {
    for (const k of [
      "e-mail",
      "campo 1",
      "1campo",
      "",
      "a".repeat(41),
      "fields[x][value]",
      "__refer",
    ])
      expect(registrableKey(k)).toBe(false);
  });
});

describe("Suggested label", () => {
  it("Replaces underscores with spaces and capitalizes the first letter", () =>
    expect(suggestedLabel("servico_desejado")).toBe("Servico desejado"));
  it("Ignores leading underscores", () => expect(suggestedLabel("_origem")).toBe("Origem"));
  it("Symbol-only keys remain unchanged", () => expect(suggestedLabel("___")).toBe("___"));
});

describe("Suggested type", () => {
  it.each([
    ["maria@example.com", "email"],
    ["https://site.example/x", "url"],
    ["2026-09-30", "date"],
    ["2026-09-30T10:00:00Z", "date"],
    ["+55 (11) 98888-7777", "phone"],
    ["11988887777", "phone"],
    ["42", "number"],
    ["3,5", "number"],
    ["true", "boolean"],
    ["quero um orçamento", "text"],
    ["x".repeat(81), "textarea"],
    ["linha 1\nlinha 2", "textarea"],
  ])("%s → %s", (value, typeLocal) => expect(suggestedType(value)).toBe(typeLocal));
  it("Nontext values", () => {
    expect(suggestedType(true)).toBe("boolean");
    expect(suggestedType(7)).toBe("number");
    expect(suggestedType(null)).toBe("text");
  });
  it("Every returned type is offered on screen", () => {
    for (const v of [
      "a@b.co",
      "http://x.y",
      "2026-01-01",
      "11999990000",
      "9",
      "true",
      "oi",
      "x".repeat(90),
    ])
      expect(REGISTRABLE_LEAD_CAPTURE_TYPES).toContain(suggestedType(v));
  });
});

describe("Add new field", () => {
  const existing = [{ key: "servico", label: "Service", type: "text" as const }];

  it("Appends while preserving existing order", () => {
    const r = withNewField(existing, "cidade", " Cidade ", "text");
    expect(r).toEqual({
      ok: true,
      fields: [...existing, { key: "cidade", label: "Cidade", type: "text" }],
    });
  });
  it("Saved output passes customFieldSchema so the server action accepts", () => {
    const r = withNewField([], "cidade", "City", "text");
    expect(r.ok && r.fields.every((f) => customFieldSchema.safeParse(f).success)).toBe(true);
  });
  it("Does not duplicate existing keys", () =>
    expect(withNewField(existing, "servico", "Other", "text")).toEqual({
      ok: false,
      motivo: "ja_cadastrado",
    }));
  it("Rejects API-invalid keys", () =>
    expect(withNewField(existing, "e-mail", "Email", "email")).toEqual({
      ok: false,
      motivo: "chave_invalida",
    }));
  it("Rejects empty labels", () =>
    expect(withNewField(existing, "cidade", "   ", "text")).toEqual({
      ok: false,
      motivo: "rotulo_vazio",
    }));
  it("Respects the pipeline field limit", () => {
    const full = Array.from({ length: MAX_PIPELINE_FIELDS }, (_, i) => ({
      key: `c${i}`,
      label: `C${i}`,
      type: "text" as const,
    }));
    expect(withNewField(full, "novo", "New", "text")).toEqual({ ok: false, motivo: "limite" });
  });
  it("Does not mutate the input list", () => {
    const before = [...existing];
    withNewField(existing, "cidade", "City", "text");
    expect(existing).toEqual(before);
  });
});
