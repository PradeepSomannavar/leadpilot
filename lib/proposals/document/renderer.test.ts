// lib/proposals/document/renderer.test.ts
import { describe, expect, it } from "vitest";

import { renderDocument } from "./renderer";
import type { BaseTemplate } from "../templates/types";

const TEMPLATE: BaseTemplate = {
  slug: "teste",
  version: 1,
  sectionOrder: ["resumo", "diagnostico", "obrigatoria_e_condicional", "fantasma"],
  sections: [
    { id: "resumo", title: "Summary", titleEs: null, body: "Projeto: {{project.name}}", bodyEs: null, required: true, conditional: false },
    { id: "diagnostico", title: "Diagnostics", titleEs: null, body: "Achado: {{survey.findings}}", bodyEs: null, required: false, conditional: true },
    { id: "obrigatoria_e_condicional", title: "Garantia", titleEs: null, body: "Prazo de garantia: {{warranty.days}}", bodyEs: null, required: true, conditional: true },
    { id: "sem_id_correspondente", title: "Nunca aparece", titleEs: null, body: "x", bodyEs: null, required: false, conditional: false },
  ],
};

describe("renderizarDocumento", () => {
  it("renderiza in the ordem of sectionOrder, with the variáveis substituíof the", () => {
    const doc = renderDocument(TEMPLATE, { project: { name: "Site Catálogo" } });
    expect(doc.secoes[0]).toMatchObject({ id: "resumo", title: "Summary", body: "Projeto: Site Catálogo" });
  });

  it("ifçãthe condicional without none dado é omitida by inteiro (§7 item 3)", () => {
    const doc = renderDocument(TEMPLATE, { project: { name: "X" } });
    expect(doc.secoes.find((s) => s.id === "diagnostico")).toBeUndefined();
  });

  it("ifçãthe condicional with dado aparece normal, with [the definir] só where faltar", () => {
    const doc = renderDocument(TEMPLATE, {
      project: { name: "X" },
      survey: { findings: "telhado com infiltração" },
    });
    expect(doc.secoes.find((s) => s.id === "diagnostico")).toMatchObject({
      body: "Achado: telhado com infiltração",
    });
  });

  it("required + conditional juntos: required vence, aparece sempre (Review Focus)", () => {
    const doc = renderDocument(TEMPLATE, { project: { name: "X" } });
    const guarantee = doc.secoes.find((s) => s.id === "obrigatoria_e_condicional");
    expect(guarantee).toBeDefined();
    expect(guarantee?.body).toBe("Prazo de garantia: [a definir]");
  });

  it("id in sectionOrder without ifçãthe correspondente nãthe lançthe (Review Focus)", () => {
    expect(() => renderDocument(TEMPLATE, {})).not.toThrow();
  });

  it("acumula variaveisFaltando só of the ifções that APARECEM in the documento", () => {
    const doc = renderDocument(TEMPLATE, { project: { name: "X" } });
    // "diagnostico" foi omitida (condicional sem dado) — sua variável NÃO entra.
    expect(doc.variaveisFaltando).not.toContain("survey.findings");
    // "obrigatoria_e_condicional" apareceu (required) — sua variável entra.
    expect(doc.variaveisFaltando).toContain("warranty.days");
  });

  it("model with sections vazio returns documento vazio, without lançar", () => {
    const empty: BaseTemplate = { slug: "vazio", version: 1, sections: [], sectionOrder: [] };
    const doc = renderDocument(empty, {});
    expect(doc.secoes).toEqual([]);
    expect(doc.variaveisFaltando).toEqual([]);
  });

  it("each ifçãthe carrega the PRÓPRIAS variáveis faltando (nãthe só the agregado)", () => {
    const doc = renderDocument(TEMPLATE, { project: { name: "X" } });
    const guarantee = doc.secoes.find((s) => s.id === "obrigatoria_e_condicional");
    expect(guarantee?.faltantes).toEqual(["warranty.days"]);
    const summary = doc.secoes.find((s) => s.id === "resumo");
    expect(summary?.faltantes).toEqual([]);
  });
});
