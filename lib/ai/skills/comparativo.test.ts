import { describe, expect, it } from "vitest";

import { compararSkill, diffLinhas } from "./comparativo";

describe("compararSkill — differences between org copy and new catalog version", () => {
  it("identical bodies → no change (empty mudou_em)", () => {
    const version = {
      description: "Objeção de frete.",
      body: "Linha um\nLinha dois",
      matcher: { any_keywords: ["frete"] },
    };
    const r = compararSkill(version, version);
    expect(r.mudou_em).toEqual([]);
    expect(r.descricao_mudou).toBe(false);
    expect(r.matcher_mudou).toBe(false);
    expect(r.corpo_mudou).toBe(false);
    expect(r.resumo).toBe("Nothing changed between the copy and the catalog.");
  });

  it("description differs → mudou_em contains descricao", () => {
    const r = compararSkill(
      { description: "Objeção de frete.", body: "X", matcher: { any_keywords: ["frete"] } },
      { description: "Objeção de frete v2.", body: "X", matcher: { any_keywords: ["frete"] } },
    );
    expect(r.mudou_em).toEqual(["descricao"]);
    expect(r.resumo).toBe("Only the description changed");
  });

  it("keyword added/removed → matcher_mudou with exact names", () => {
    const r = compararSkill(
      { description: "D", body: "X", matcher: { any_keywords: ["frete", "entrega"] } },
      { description: "D", body: "X", matcher: { any_keywords: ["frete", "prazo"] } },
    );
    expect(r.matcher_mudou).toBe(true);
    expect(r.any_adicionadas).toEqual(["prazo"]);
    expect(r.any_removidas).toEqual(["entrega"]);

    expect(r.mudou_em).toEqual(["matcher"]);
  });

  it("procedure gains a line → corpo_mudou counts added/removed lines", () => {
    const r = compararSkill(
      { description: "D", body: "Linha um\nLinha dois", matcher: { any_keywords: ["frete"] } },
      { description: "D", body: "Linha um\nLinha dois\nLinha tres", matcher: { any_keywords: ["frete"] } },
    );
    expect(r.corpo_mudou).toBe(true);
    expect(r.linhas_adicionadas).toBe(1);
    expect(r.linhas_removidas).toBe(0);
    expect(r.mudou_em).toEqual(["corpo"]);
    expect(r.resumo).toBe("Only o procedimento (corpo) changed");
  });

  it("everything differs → mudou_em with all three fields and named summary", () => {
    const r = compararSkill(
      {
        description: "Antiga",
        body: "Procedimento antigo",
        matcher: { any_keywords: ["a"], probe_keywords: ["p1"] },
      },
      {
        description: "New",
        body: "Procedimento novo, maior\ncom mais uma linha",
        matcher: { any_keywords: ["a", "b"] },
      },
    );
    expect(r.mudou_em).toEqual(["descricao", "matcher", "corpo"]);
    expect(r.resumo).toBe("Mudou the description, the activation keywords e o procedimento (corpo)");
  });

  it("two lines added and one removed in the body middle", () => {
    const r = compararSkill(
      { description: "D", body: "a\nb\nc", matcher: { any_keywords: ["x"] } },
      { description: "D", body: "a\nb2\nc\nz", matcher: { any_keywords: ["x"] } },
    );
    expect(r.linhas_adicionadas).toBe(2);
    expect(r.linhas_removidas).toBe(1);
    expect(r.corpo_mudou).toBe(true);
  });

  it("matcher `{}` (column default) does not throw; only the keyword-bearing side counts", () => {
    const r = compararSkill(
      { description: "D", body: "X", matcher: {} },
      { description: "D", body: "X", matcher: { any_keywords: ["frete"] } },
    );
    expect(r.any_adicionadas).toEqual(["frete"]);
    expect(r.any_removidas).toEqual([]);
    expect(r.mudou_em).toEqual(["matcher"]);
  });

  it("new catalog activation tag (any_tags) → matcher_mudou and tags_adicionadas", () => {
    const r = compararSkill(
      { description: "D", body: "X", matcher: { any_keywords: ["frete"] } },
      { description: "D", body: "X", matcher: { any_keywords: ["frete"], any_tags: ["odonto"] } },
    );
    expect(r.tags_adicionadas).toEqual(["odonto"]);
    expect(r.tags_removidas).toEqual([]);
    expect(r.any_adicionadas).toEqual([]);
    expect(r.matcher_mudou).toBe(true);
    expect(r.mudou_em).toEqual(["matcher"]);
  });

  it("any_tags absent on both sides remains equal (legacy-skill tolerance)", () => {
    const r = compararSkill(
      { description: "D", body: "X", matcher: { any_keywords: ["frete"] } },
      { description: "D", body: "X", matcher: { any_keywords: ["frete"] } },
    );
    expect(r.tags_adicionadas).toEqual([]);
    expect(r.tags_removidas).toEqual([]);
    expect(r.matcher_mudou).toBe(false);
  });
});

describe("diffLinhas — procedure line LCS", () => {
  it("equal bodies → 0/0", () => {
    expect(diffLinhas("a\nb", "a\nb")).toEqual({ adicionadas: 0, removidas: 0 });
  });

  it("empty versus full body counts everything as added", () => {
    expect(diffLinhas("", "a\nb\nc")).toEqual({ adicionadas: 3, removidas: 0 });
  });

  it("reordering lines changes the procedure (order matters) and counts in the diff", () => {

    expect(diffLinhas("a\nb\nc", "c\nb\na")).toEqual({ adicionadas: 2, removidas: 2 });
  });
});