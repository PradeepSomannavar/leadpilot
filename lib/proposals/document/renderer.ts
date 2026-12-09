// lib/proposals/document/renderer.ts
import { extractVariables, replaceVariables } from "./variaveis";
import type { BaseTemplate, TemplateSection } from "../templates/tipos";

export interface RenderedSection {
  id: string;
  title: string;
  body: string;
  faltantes: string[];
}

export interface RenderedDocument {
  secoes: RenderedSection[];
  variaveisFaltando: string[];
}


function conditionalHasAnyValue(section: TemplateSection, data: Record<string, unknown>): boolean {
  const paths = extractVariables(section.body);
  if (paths.length === 0) return true;
  return replaceVariables(section.body, data).faltantes.length < paths.length;
}

export function renderDocument(template: BaseTemplate, data: Record<string, unknown>): RenderedDocument {
  const byId = new Map(template.sections.map((s) => [s.id, s]));
  const sections: RenderedSection[] = [];
  const variablesMissing: string[] = [];

  for (const id of template.sectionOrder) {
    const section = byId.get(id);
    if (!section) continue;

    if (section.conditional && !section.required && !conditionalHasAnyValue(section, data)) {
      continue; // omitida por inteiro, sem rastro.
    }

    const { textoRenderizado: textRendered, faltantes: missing } = replaceVariables(section.body, data);
    sections.push({ id: section.id, title: section.title, body: textRendered, faltantes: missing });
    variablesMissing.push(...missing);
  }

  return { secoes: sections, variaveisFaltando: variablesMissing };
}
