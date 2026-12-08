import { describe, expect, it } from "vitest";
import { BASE_TEMPLATES } from "./catalogo-base";

const SLUGS_EXPECTED = [
  "site_institucional",
  "landing_page",
  "ecommerce",
  "catalogo_imobiliario",
  "site_profissional",
  "sistema_web",
  "automacao",
  "projeto_personalizado",
];

describe("MODELOS_BASE — catálogo de modelos da plataforma (código, não banco)", () => {
  it("tem os 8 modelos-piloto (pacote de modelos do dono, trazido em 25/09/2026)", () => {
    expect(Object.keys(BASE_TEMPLATES).sort()).toEqual([...SLUGS_EXPECTED].sort());
  });

  it("é um objeto congelado — ninguém muta o catálogo em runtime", () => {
    expect(Object.isFrozen(BASE_TEMPLATES)).toBe(true);
  });

  it.each(SLUGS_EXPECTED)("%s: slug bate com a chave, version é número, tem pelo menos 1 seção", (slug) => {
    const template = BASE_TEMPLATES[slug]!;
    expect(template.slug).toBe(slug);
    expect(typeof template.version).toBe("number");
    expect(template.sections.length).toBeGreaterThan(0);
  });

  it.each(SLUGS_EXPECTED)("%s: sectionOrder não tem id fantasma nem deixa seção de fora", (slug) => {
    const template = BASE_TEMPLATES[slug]!;
    const idsOfSections = template.sections.map((s) => s.id).sort();
    const idsOfOrder = [...template.sectionOrder].sort();
    expect(idsOfOrder).toEqual(idsOfSections);
  });
});
