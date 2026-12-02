import { describe, expect, it } from "vitest";

import { vocabularioDeTagsSchema } from "@/lib/schemas/tags";


const refusal = (entry: unknown): string | null => {
  const r = vocabularioDeTagsSchema.safeParse(entry);
  if (r.success) return null;
  return r.error.issues[0]?.message ?? "";
};

describe("vocabularyDeTagsSchema — what the route refuses before touching the bank", () => {
  it("rename without target is refused as target_required", () => {
    expect(refusal({ acao: "renomear", tag: "a" })).toBe("destino_obrigatorio");
  });

  it("joining together without a destination too — joining together is not an operation", () => {
    expect(refusal({ acao: "juntar", tag: "a" })).toBe("destino_obrigatorio");
  });

  it("rename to the exact same name, after trimming, is destination_equal_to_tag", () => {
    expect(refusal({ acao: "renomear", tag: " VIP ", destino: "VIP" })).toBe("destino_igual_a_tag");
  });

  it.each([
    ["vip", "VIP"],
    ["Prospecting", "prospecção"],
  ])("renaming %s to %s preserves the spelling requested for the operation", (tag, destination) => {
    expect(vocabularioDeTagsSchema.parse({ acao: "renomear", tag, destino: destination })).toEqual({
      acao: "renomear", tag, destino: destination,
    });
  });

  it("add 'vip' to 'VIP' PASS — this is the case for deduplicating spelling", () => {


    expect(vocabularioDeTagsSchema.safeParse({ acao: "juntar", tag: "vip", destino: "VIP" }).success).toBe(true);
  });

  it("delete does not ask for destination", () => {
    expect(vocabularioDeTagsSchema.safeParse({ acao: "excluir", tag: "a" }).success).toBe(true);
  });

  it("action outside of the three is acao_invalida", () => {
    expect(refusal({ acao: "apagar", tag: "a" })).toBe("acao_invalida");
  });

  it("empty or space-only tag is mandatory_tag", () => {
    expect(refusal({ acao: "excluir", tag: "" })).toBe("tag_obrigatoria");
    expect(refusal({ acao: "excluir", tag: "   " })).toBe("tag_obrigatoria");
  });

  it("label above the ceiling of the Inbox selector is rejected", () => {


    expect(refusal({ acao: "excluir", tag: "x".repeat(61) })).toBe("tag_longa_demais");
    expect(vocabularioDeTagsSchema.safeParse({ acao: "excluir", tag: "x".repeat(60) }).success).toBe(true);
  });
});

describe("vocabularyDeTagsSchema — the color (issue #1271, slice S6)", () => {

  const normalizado = (entry: unknown) => vocabularioDeTagsSchema.parse(entry) as {
    cor?: string | null;
  };

  it("define_color without the `cor` field is mandatory_color", () => {


    expect(refusal({ acao: "definir_cor", tag: "vip" })).toBe("cor_obrigatoria");
  });

  it("define_color with `cor: null` PASS — this is the request to remove the color", () => {
    expect(vocabularioDeTagsSchema.safeParse({ acao: "definir_cor", tag: "vip", cor: null }).success).toBe(true);
  });

  it("the color is normalized: `#ABC`, without hash marks and with space they become `#aabbcc`", () => {
    for (const bruto of ["#AABBCC", "aabbcc", " #aabbcc "]) {
      expect(normalizado({ acao: "definir_cor", tag: "vip", cor: bruto }).cor).toBe("#aabbcc");
    }


    expect(normalizado({ acao: "definir_cor", tag: "vip", cor: "#f0a" }).cor).toBe("#ff00aa");
  });

  it("malformed color is invalid_color — name, 5 digits, character outside of hex", () => {
    for (const bad of ["verde", "#12345", "#zzzzzz", "rgb(0,0,0)", "#0091ff;"]) {
      expect(refusal({ acao: "definir_cor", tag: "vip", cor: bad }), bad).toBe("cor_invalida");
    }
  });

  it("define_cor does not rename: destination together is destination_invalido_para_acao", () => {


    expect(refusal({ acao: "definir_cor", tag: "vip", destino: "VIP", cor: "#0091ff" })).toBe(
      "destino_invalido_para_acao",
    );
  });

  it("actions that speak of NAME refuse color together (cor_invalida_para_acao)", () => {

    for (const action of ["renomear", "juntar", "excluir"]) {
      expect(
        refusal({ acao: action, tag: "vip", destino: action === "excluir" ? undefined : "VIP", cor: "#0091ff" }),
        action,
      ).toBe("cor_invalida_para_acao");
    }
  });

  it("the new action did not open the door to non-existent actions", () => {
    expect(refusal({ acao: "definir_corzinha", tag: "vip", cor: "#0091ff" })).toBe("acao_invalida");
  });
});
