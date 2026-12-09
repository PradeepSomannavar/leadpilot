// lib/proposals/document/documento-da-proposta.ts
import type { SupabaseClient } from "@supabase/supabase-js";

import { resolveTemplate, type ResolvedTemplate } from "../templates/resolver";
import { buildDocumentData, type ContactForDocument, type ProposalDataForDocument } from "./montar-dados";
import { readDocumentDeal } from "./negocio-do-documento";
import { renderDocument, type RenderedSection } from "./renderer";
import { fillLocation, variableLabel, type FillLocation } from "./rotulos-das-variaveis";

export interface ProposalForDocument extends ProposalDataForDocument {
  template_slug: string | null;
  secoes_editadas: unknown;
}

export interface DocumentSection extends RenderedSection {
  editada: boolean;
}

export interface MissingField {
  caminho: string;
  rotulo: string;
  onde: FillLocation;
  secoes: string[];
}

export interface ProposalDocument {
  modelo: ResolvedTemplate;
  secoes: DocumentSection[];

  pendencias: string[];

  camposFaltando: MissingField[];
}


export function readEditedSections(value: unknown): Record<string, string> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return {};
  const output: Record<string, string> = {};
  for (const [key, text] of Object.entries(value as Record<string, unknown>)) {
    if (typeof text === "string") output[key] = text;
  }
  return output;
}

function fieldsMissingOf(
  sections: DocumentSection[],
  labelsOfDeal?: Readonly<Record<string, string>>,
): MissingField[] {
  const byPath = new Map<string, MissingField>();
  for (const section of sections) {
    for (const path of section.faltantes) {
      const existing = byPath.get(path);
      if (existing) {
        if (!existing.secoes.includes(section.id)) existing.secoes.push(section.id);
        continue;
      }
      byPath.set(path, {
        caminho: path,
        rotulo: variableLabel(path, labelsOfDeal),
        onde: fillLocation(path),
        secoes: [section.id],
      });
    }
  }
  return [...byPath.values()];
}


export async function buildProposalDocument(
  db: SupabaseClient,
  organizationId: string,
  proposal: ProposalForDocument,
  contact: ContactForDocument | null,
): Promise<ProposalDocument | null> {
  if (!proposal.template_slug) return null;
  const template = await resolveTemplate(db, organizationId, proposal.template_slug);
  if (!template) return null;



  const deal = await readDocumentDeal(db, organizationId, proposal.lead_id ?? null, proposal.moeda);

  const rendered = renderDocument(
    template,
    buildDocumentData(proposal, contact, deal?.dados ?? null),
  );
  const edited = readEditedSections(proposal.secoes_editadas);
  const sections: DocumentSection[] = rendered.secoes.map((s) =>
    edited[s.id] !== undefined
      ? { ...s, body: edited[s.id]!, faltantes: [], editada: true }
      : { ...s, editada: false },
  );

  return {
    modelo: template,
    secoes: sections,
    pendencias: sections.flatMap((s) => s.faltantes),
    camposFaltando: fieldsMissingOf(sections, deal?.rotulos),
  };
}
