// lib/propostas/documento/renderer.ts
import { extrairVariaveis, substituirVariaveis } from "./variaveis";
import type { ModeloBase, SecaoDoModelo } from "../modelos/tipos";

export interface SecaoRenderizada {
  id: string;
  title: string;
  body: string;
  faltantes: string[];
}

export interface DocumentoRenderizado {
  secoes: SecaoRenderizada[];
  variaveisFaltando: string[];
}


function conditionalHasAnyValue(section: SecaoDoModelo, data: Record<string, unknown>): boolean {
  const paths = extrairVariaveis(section.body);
  if (paths.length === 0) return true;
  return substituirVariaveis(section.body, data).faltantes.length < paths.length;
}

export function renderizarDocumento(template: ModeloBase, data: Record<string, unknown>): DocumentoRenderizado {
  const byId = new Map(template.sections.map((s) => [s.id, s]));
  const sections: SecaoRenderizada[] = [];
  const variablesMissing: string[] = [];

  for (const id of template.sectionOrder) {
    const section = byId.get(id);
    if (!section) continue;

    if (section.conditional && !section.required && !conditionalHasAnyValue(section, data)) {
      continue; // omitida por inteiro, sem rastro.
    }

    const { textoRenderizado: textRendered, faltantes: missing } = substituirVariaveis(section.body, data);
    sections.push({ id: section.id, title: section.title, body: textRendered, faltantes: missing });
    variablesMissing.push(...missing);
  }

  return { secoes: sections, variaveisFaltando: variablesMissing };
}
