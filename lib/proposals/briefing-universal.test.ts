// lib/proposals/briefing-universal.test.ts
import { describe, expect, it } from "vitest";

import {
  BRIEFING_CATEGORIES,
  missingCategories,
  briefingConfirmationSchema,
  phraseMatches,
  normalize,
  briefingCoreSchema,
} from "./briefing-universal";

function coreComplete() {
  return {
    objetivo: "Vender mais pelo site",
    entregas: "Site com catálogo e contato",
    o_que_o_cliente_tem: "Domínio e logo",
    responsabilidades: "Cliente manda fotos, empresa monta",
    prazo: "Até o fim do mês",
    decisao_e_orcamento: "O dono decide, faixa de 5 mil",
    referencia: "Gosta do site da Perfil",
  };
}

describe("categoriasFaltando", () => {
  it("núcleo completo nãthe deve nada", () => {
    expect(missingCategories({ nucleo: coreComplete() })).toEqual([]);
  });

  it("aponta the chaves ausentes", () => {
    const rest = coreComplete() as Record<string, unknown>;
    delete rest.prazo;
    delete rest.referencia;
    expect(missingCategories({ nucleo: rest })).toEqual(["prazo", "referencia"]);
  });

  it("string vazia or só espaçthe conta how faltando", () => {
    expect(missingCategories({ nucleo: { ...coreComplete(), prazo: "   " } })).toEqual(["prazo"]);
  });

  it('"cliente_nao_sabe" and "nao_se_aplica" contam how preenchido', () => {
    const core = { ...coreComplete(), referencia: "cliente_nao_sabe", prazo: "nao_se_aplica" };
    expect(missingCategories({ nucleo: core })).toEqual([]);
  });

  it("briefing ausente or malformado returns the 7, without lançar", () => {
    expect(missingCategories(undefined)).toHaveLength(7);
    expect(missingCategories(null)).toHaveLength(7);
    expect(missingCategories("texto solto")).toHaveLength(7);
    expect(missingCategories({ nucleo: "não é objeto" })).toHaveLength(7);
    expect(() => missingCategories({ nucleo: { objetivo: 42 } })).not.toThrow();
    expect(missingCategories({ nucleo: { objetivo: 42 } })).toContain("objetivo");
  });
});

describe("fraseConfere", () => {
  it('message inteira "sim" casa', () => {
    expect(phraseMatches("sim", ["Sim"])).toBe(true);
  });

  it('"sim" NÃthe casa dentro of "assim that puder"', () => {
    expect(phraseMatches("sim", ["assim que puder"])).toBe(false);
  });

  it("trecho of 12+ caracteres casa with acento and maiúsculas diferentes", () => {
    expect(phraseMatches("CERTO, PODE MANDAR", ["certo, pode mandar o resumo"])).toBe(true);
    expect(phraseMatches("pode mandar o resumo", ["Certo, póde mandar o resúmo!"])).toBe(true);
  });

  it("trecho curto nãthe casa dentro of message maior", () => {
    expect(phraseMatches("pode mandar", ["certo, pode mandar o resumo"])).toBe(false);
  });

  it("frase vazia or nãthe-string NEVER confere", () => {
    expect(phraseMatches("", [""])).toBe(false);
    expect(phraseMatches("   ", ["   "])).toBe(false);
    expect(phraseMatches(null, ["sim"])).toBe(false);
    expect(phraseMatches("sim", [])).toBe(false);
  });

  it("normalizar tira acento, caixa and espaçthe sobrando", () => {
    expect(normalize("  CERTO,   Póde   Mandar  ")).toBe("certo, pode mandar");
  });
});

describe("schemas of the briefing", () => {
  it("núcleo completo passes, with the marcas explícitas", () => {
    expect(briefingCoreSchema.safeParse(coreComplete()).success).toBe(true);
    expect(
      briefingCoreSchema.safeParse({ ...coreComplete(), referencia: "cliente_nao_sabe" }).success,
    ).toBe(true);
  });

  it("núcleo with categoria vazia or ausente reprova", () => {
    expect(briefingCoreSchema.safeParse({ ...coreComplete(), prazo: "" }).success).toBe(false);
    const withoutDeadline = coreComplete() as Record<string, unknown>;
    delete withoutDeadline.prazo;
    expect(briefingCoreSchema.safeParse(withoutDeadline).success).toBe(false);
  });

  it("confirmaçãthe exige the frase of the cliente", () => {
    expect(briefingConfirmationSchema.safeParse({ frase_do_cliente: "certo, pode mandar" }).success).toBe(true);
    expect(briefingConfirmationSchema.safeParse({}).success).toBe(false);
  });

  it("sãthe 7 categorias, each the with chave, rótulo and orientaçãthe", () => {
    expect(BRIEFING_CATEGORIES).toHaveLength(7);
    for (const category of BRIEFING_CATEGORIES) {
      expect(category.chave.trim()).not.toBe("");
      expect(category.rotulo.trim()).not.toBe("");
      expect(category.orientacao.trim()).not.toBe("");
    }
  });
});
