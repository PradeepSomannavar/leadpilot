import { describe, expect, it } from "vitest";

import { mapLinha } from "@/lib/contacts/csv";
import { normalizarTag, normalizarTags } from "@/lib/contacts/tag-normalizada";
import {
  contactCreateSchema,
  contactListQuerySchema,
  contactPatchSchema,
} from "@/lib/schemas/contacts";

describe("normalizeTag / normalizeTags (the single rule)", () => {
  it("mixed box and space at the ends become lower case", () => {
    expect(normalizarTag("VIP")).toBe("vip");
    expect(normalizarTag("  Vip  ")).toBe("vip");
    expect(normalizarTag("São Paulo")).toBe("são paulo");
  });

  it("the 40-character ceiling applies per marker, not the list", () => {
    expect(normalizarTag("a".repeat(45))).toBe("a".repeat(40));
    expect(normalizarTags(["b".repeat(45), "curto"])).toEqual(["b".repeat(40), "curto"]);
  });

  it("list: discards empty, does not repeat and preserves the order of first appearance", () => {
    expect(normalizarTags(["VIP", " vip ", "", "   ", "Suporte", "VIP"])).toEqual([
      "vip",
      "suporte",
    ]);
    expect(normalizarTags([])).toEqual([]);
  });
});

describe("what the writing records is what the filter looks for (#1224)", () => {
  it("contactCreateSchema writes the marker in lower case", () => {
    const created = contactCreateSchema.parse({
      name: "Cliente Exemplo",
      email: "cliente@exemplo.com",
      tags: ["VIP", " vip ", "Suporte"],
    });

    expect(created.tags).toEqual(["vip", "suporte"]);
  });

  it("contactPatchSchema writes the marker in lower case", () => {
    expect(contactPatchSchema.parse({ tags: ["VIP"] }).tags).toEqual(["vip"]);
  });

  it("the filter searches for the same value that the record recorded", () => {
    const created = contactCreateSchema.parse({ tags: ["VIP"] });
    const filter = contactListQuerySchema.parse({ tag: "VIP" });

    expect(created.tags).toEqual([...(filter.tag ?? [])]);
  });
});

describe("CSV import normalizes the spreadsheet marker", () => {
  it("mixed case, space at the ends and repeated enter as a single marker", () => {
    const { contato: contact, motivo: reason } = mapLinha(
      ["Cliente Exemplo", "cliente@exemplo.com", "VIP; Suporte |vip"],
      { name: 0, email: 1, tags: 2 },
    );

    expect(reason).toBeNull();
    expect(contact.tags).toEqual(["vip", "suporte"]);
  });

  it("the limit of 20 markers on the spreadsheet remains valid", () => {
    const spreadsheet = Array.from({ length: 25 }, (_, i) => `Marcador ${i}`).join(";");

    const { contato: contact } = mapLinha(
      ["Cliente Exemplo", "cliente@exemplo.com", spreadsheet],
      { name: 0, email: 1, tags: 2 },
    );

    expect(contact.tags).toHaveLength(20);
    expect(contact.tags?.[0]).toBe("marcador 0");
  });

  it("Empty marker column does not create marker", () => {
    const { contato: contact } = mapLinha(
      ["Cliente Exemplo", "cliente@exemplo.com", "  ; | "],
      { name: 0, email: 1, tags: 2 },
    );

    expect(contact.tags).toBeUndefined();
  });
});
