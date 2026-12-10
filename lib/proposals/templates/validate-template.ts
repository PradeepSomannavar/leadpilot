// lib/proposals/templates/validate-template.ts
import { extractVariables } from "../document/variables";
import type { TemplateSection } from "./types";

export interface EditableTemplate {
  nome: string;
  descricao: string | null;
  sections: TemplateSection[];
  sectionOrder: string[];
}

export interface TemplateError {
  campo: string;
  mensagem: string;
}

const ID_OF_SECTION = /^[a-z][a-z0-9_]{0,40}$/;
const SEGMENTS_FORBIDDEN = new Set(["__proto__", "constructor", "prototype"]);
const MAXIMUM_OF_SECTIONS = 40;

export function validateTemplate(m: EditableTemplate): TemplateError[] {
  const errors: TemplateError[] = [];
  const name = m.nome.trim();
  if (name.length < 2 || name.length > 80) errors.push({ campo: "nome", mensagem: "The name must be 2 to 80 characters long." });
  if ((m.descricao ?? "").length > 300) errors.push({ campo: "descricao", mensagem: "The description is over 300 characters." });
  if (m.sections.length === 0) errors.push({ campo: "sections", mensagem: "The template needs at least one section." });
  if (m.sections.length > MAXIMUM_OF_SECTIONS) errors.push({ campo: "sections", mensagem: `The template goes over ${MAXIMUM_OF_SECTIONS} sections.` });

  const seen = new Set<string>();
  m.sections.forEach((s, i) => {
    if (!ID_OF_SECTION.test(s.id)) {
      errors.push({ campo: `sections.${i}.id`, mensagem: "Section identifier: lowercase letters, numbers and _ (must start with a letter)." });
    } else if (seen.has(s.id)) {
      errors.push({ campo: `sections.${i}.id`, mensagem: `Repeated section identifier: ${s.id}.` });
    }
    seen.add(s.id);
    if (s.title.trim().length === 0 || s.title.length > 120) {
      errors.push({ campo: `sections.${i}.title`, mensagem: "The section title must be 1 to 120 characters long." });
    }
    if (s.body.trim().length === 0 || s.body.length > 20000) {
      errors.push({ campo: `sections.${i}.body`, mensagem: "The section text must be 1 to 20,000 characters long." });
      return;
    }
    const openings = (s.body.match(/\{\{/g) ?? []).length;
    const variables = extractVariables(s.body);
    const complete = (s.body.match(/\{\{[a-zA-Z0-9_.]+\}\}/g) ?? []).length;
    if (openings !== complete) {
      errors.push({ campo: `sections.${i}.body`, mensagem: "There's an unclosed variable, or an invalid character, between {{ and }}." });
    } else if (variables.some((v) => v.split(".").some((seg) => SEGMENTS_FORBIDDEN.has(seg) || seg.length === 0))) {
      errors.push({ campo: `sections.${i}.body`, mensagem: "Variable name not allowed." });
    }
  });

  const order = [...m.sectionOrder].sort().join("|");
  const ids = m.sections.map((s) => s.id).sort().join("|");
  if (order !== ids) errors.push({ campo: "sectionOrder", mensagem: "The section order doesn't match the template's sections." });

  return errors;
}

export function companySlug(name: string): string {
  const base = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 51);
  return `empresa_${base || "modelo"}`;
}
