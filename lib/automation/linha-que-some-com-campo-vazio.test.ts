import { describe, expect, it } from "vitest";

import { renderizar } from "@/lib/campanhas/renderizador";
import { renderTemplate } from "@/lib/automation/template";
import { renderizarTextoDeFollowup } from "@/lib/automation/texto-do-followup";
import { resolverVariaveis } from "@/lib/variaveis/resolvedor";


function context(
  fields: Record<string, unknown>,
  organization: { idioma?: string; fuso?: string } = {},
): Record<string, unknown> {
  return {
    contact: { name: "Ana", phone_number: "+551****7777" },
    lead: { title: "Seguro de viagem", custom_fields: fields },
    __render: organization,
  };
}


const ISSUE_BODY = [
  "Sua viagem está confirmada.",
  "🔢 Apólice: {{seguro_apolice}}",
  "📞 Assistência 24h: {{seguro_emergencia}}",
].join("\n");

describe("(a) the label line disappears when its field is empty", () => {
  it("⚠️ issue body with BOTH fields empty leaves neither labels nor gaps", () => {
    const withBlocks = [
      "Sua viagem está confirmada.",
      "{{#seguro_apolice}}🔢 Apólice: {{seguro_apolice}}{{/seguro_apolice}}",
      "{{#seguro_emergencia}}📞 Assistência 24h: {{seguro_emergencia}}{{/seguro_emergencia}}",
    ].join("\n");



    const before = [
      "Sua viagem está confirmada.",
      "🔢 Apólice: {{seguro_apolice}}",
      "📞 Assistência 24h: {{seguro_emergencia}}",
    ].join("\n");
    expect(renderTemplate(before, context({}))).toBe(
      ["Sua viagem está confirmada.", "🔢 Apólice: ", "📞 Assistência 24h: "].join("\n"),
    );


    expect(renderTemplate(withBlocks, context({}))).toBe("Sua viagem está confirmada.");
  });

  it("filled fields retain their lines; empty neighbors disappear without blank lines", () => {
    const withBlocks = [
      "Sua viagem está confirmada.",
      "{{#seguro_apolice}}🔢 Apólice: {{seguro_apolice}}{{/seguro_apolice}}",
      "{{#seguro_emergencia}}📞 Assistência 24h: {{seguro_emergencia}}{{/seguro_emergencia}}",
      "Qualquer dúvida, fale com a gente.",
    ].join("\n");

    expect(renderTemplate(withBlocks, context({ seguro_apolice: "AP-9981" }))).toBe(
      [
        "Sua viagem está confirmada.",
        "🔢 Apólice: AP-9981",
        "Qualquer dúvida, fale com a gente.",
      ].join("\n"),
    );
  });

  it("bodies WITHOUT blocks remain identical for existing users", () => {
    expect(renderTemplate(ISSUE_BODY, context({}))).toBe(
      ["Sua viagem está confirmada.", "🔢 Apólice: ", "📞 Assistência 24h: "].join("\n"),
    );
  });
});

describe("(b) block with a value and date in the organization's language on the same line", () => {
  it("`{{#data_inicio}}` + `{{data_inicio|data}}` uses the English date format", () => {
    const body = [
      "Seguro contratado.",
      "{{#data_inicio}}🗓️ Início: {{data_inicio|data}}{{/data_inicio}}",
      "{{#data_fim}}🗓️ Fim: {{data_fim|data}}{{/data_fim}}",
    ].join("\n");

    expect(renderTemplate(body, context({ data_inicio: "2026-11-20" }))).toBe(
      ["Seguro contratado.", "🗓️ Início: 11/20/2026"].join("\n"),
    );
  });

  it("the same body keeps the English date format in Spanish locale", () => {
    const body = "{{#data_inicio}}Inicio: {{data_inicio|data}}{{/data_inicio}}";
    expect(renderTemplate(body, context({ data_inicio: "2026-11-20" }, { idioma: "es" }))).toBe(
      "Inicio: 11/20/2026",
    );
  });
});

describe("(c) each screen keeps its existing policy", () => {
  it("follow-up (`remover` policy) deletes empty-field lines", () => {
    const text =
      "Oi {{primeiro_nome}}!\n{{#lead.title}}Sobre: {{lead.title}}{{/lead.title}}\nAté logo.";
    expect(renderizarTextoDeFollowup(text, { contact: { name: "Ana" } })).toBe(
      "Oi Ana!\nAté logo.",
    );
  });

  it("Inbox (`literal` policy) KEEPS the line: drafts show the token", () => {
    const resolved = resolverVariaveis(
      "Apólice: {{#seguro_apolice}}{{seguro_apolice}}{{/seguro_apolice}}",
      { lead: { custom_fields: {} } },
      { fonte: "inbox", quandoVazio: "literal" },
    );
    expect(resolved.texto).toBe("Apólice: {{seguro_apolice}}");
  });

  it("campaign (`pular` policy) KEEPS the line and flags the recipient", () => {
    const resolved = renderizar(
      "Apólice: {{#seguro_apolice}}{{lead.seguro_apolice}}{{/seguro_apolice}}",
      { nome: "Ana", lead: {} },
    );
    expect(resolved.texto).toContain("{{lead.seguro_apolice}}");
    expect(resolved.faltando).toContain("lead.seguro_apolice");
  });
});

describe("(d) malformed syntax does not erase content", () => {
  it("unclosed `{{#campo}}` remains text and preserves the rest of the sentence", () => {
    const text = "Antes {{#seguro_apolice}} depois";
    expect(renderTemplate(text, context({}))).toBe("Antes {{#seguro_apolice}} depois");
  });

  it("a closing tag with ANOTHER name does not close the block", () => {
    const text = "{{#a}}A{{/b}}";
    expect(renderTemplate(text, context({ a: "1" }))).toBe("{{#a}}A{{/b}}");
  });
});

describe("(e) inline blocks: only the contents disappear; the line stays", () => {
  it("text before and after the block survives", () => {
    const text = "Apólice: {{#seguro_apolice}}nº {{seguro_apolice}}{{/seguro_apolice}} (via app)";
    expect(renderTemplate(text, context({}))).toBe("Apólice:  (via app)");
  });
});

describe("(f) email: subject and body use the same renderer", () => {
  it("subject with an empty block loses only the conditional segment", () => {
    const subject = "Sua viagem{{#seguro_apolice}} — apólice {{seguro_apolice}}{{/seguro_apolice}}";
    expect(renderTemplate(subject, context({}))).toBe("Sua viagem");
    expect(renderTemplate(subject, context({ seguro_apolice: "AP-9981" }))).toBe(
      "Sua viagem — apólice AP-9981",
    );
  });
});
