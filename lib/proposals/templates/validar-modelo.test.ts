// lib/proposals/templates/validate-template.test.ts
import { describe, expect, it } from "vitest";

import { BASE_TEMPLATES } from "./catalog-base";
import { TEMPLATE_LABEL } from "./labels";
import { companySlug, validateTemplate, type EditableTemplate } from "./validate-template";

const section = (id: string, body = "Texto de {{project.name}}.") => ({
  id, title: `Título ${id}`, titleEs: null, body, bodyEs: null, required: true, conditional: false,
});

function template(over: Partial<EditableTemplate> = {}): EditableTemplate {
  return { nome: "Locação", descricao: null, sections: [section("summary"), section("terms")], sectionOrder: ["summary", "terms"], ...over };
}

describe("validarModelo", () => {
  it("the 8 modelos of the plataforma sãthe válidos (controle positivo)", () => {
    for (const [slug, m] of Object.entries(BASE_TEMPLATES)) {
      expect(validateTemplate({ nome: TEMPLATE_LABEL[slug]!, descricao: null, sections: m.sections, sectionOrder: m.sectionOrder }), slug).toEqual([]);
    }
  });

  it("rejection model without ifçãthe", () => {
    expect(validateTemplate(template({ sections: [], sectionOrder: [] })).map((e) => e.campo)).toContain("sections");
  });

  it("rejection id repetido and id fora of the formato", () => {
    const errors = validateTemplate(template({ sections: [section("a"), section("a"), section("Com Espaço")], sectionOrder: ["a", "a", "Com Espaço"] }));
    expect(errors.some((e) => e.mensagem.includes("repetido"))).toBe(true);
    expect(errors.some((e) => e.campo === "sections.2.id")).toBe(true);
  });

  it("rejection sectionOrder that nãthe bate with the ifções", () => {
    expect(validateTemplate(template({ sectionOrder: ["summary"] })).map((e) => e.campo)).toContain("sectionOrder");
  });

  it("rejection {{ without fechar and variável with segmento perigoso", () => {
    const errors = validateTemplate(template({ sections: [section("summary", "Texto {{project.name"), section("terms", "{{__proto__.x}}")] }));
    expect(errors.map((e) => e.campo)).toEqual(expect.arrayContaining(["sections.0.body", "sections.1.body"]));
  });

  it("rejection name curto demais and título vazio", () => {
    const errors = validateTemplate(template({ nome: "x", sections: [{ ...section("summary"), title: " " }, section("terms")] }));
    expect(errors.map((e) => e.campo)).toEqual(expect.arrayContaining(["nome", "sections.0.title"]));
  });
});

describe("slugDaEmpresa", () => {
  it("minúsculo, without acento, with prefixo", () => {
    expect(companySlug("Locação por Temporada!")).toBe("empresa_locacao_por_temporada");
  });
  it("name só of símbolos still gera slug válido", () => {
    expect(companySlug("!!!")).toBe("empresa_modelo");
  });
});
