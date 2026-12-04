// lib/propostas/documento/documento-da-proposta.ts
import type { SupabaseClient } from "@supabase/supabase-js";

import { resolverModelo, type ModeloResolvido } from "../modelos/resolver";
import { montarDadosDoDocumento, type ContatoParaDocumento, type DadosDaPropostaParaDocumento } from "./montar-dados";
import { lerNegocioDoDocumento } from "./negocio-do-documento";
import { renderizarDocumento, type SecaoRenderizada } from "./renderer";
import { ondePreencher, rotuloDaVariavel, type OndePreencher } from "./rotulos-das-variaveis";

export interface PropostaParaDocumento extends DadosDaPropostaParaDocumento {
  template_slug: string | null;
  secoes_editadas: unknown;
}

export interface SecaoDoDocumento extends SecaoRenderizada {
  editada: boolean;
}

export interface CampoFaltando {
  caminho: string;
  rotulo: string;
  onde: OndePreencher;
  secoes: string[];
}

export interface DocumentoDaProposta {
  modelo: ModeloResolvido;
  secoes: SecaoDoDocumento[];

  pendencias: string[];

  camposFaltando: CampoFaltando[];
}


export function lerSecoesEditadas(value: unknown): Record<string, string> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return {};
  const output: Record<string, string> = {};
  for (const [key, text] of Object.entries(value as Record<string, unknown>)) {
    if (typeof text === "string") output[key] = text;
  }
  return output;
}

function fieldsMissingOf(
  sections: SecaoDoDocumento[],
  labelsOfDeal?: Readonly<Record<string, string>>,
): CampoFaltando[] {
  const byPath = new Map<string, CampoFaltando>();
  for (const section of sections) {
    for (const path of section.faltantes) {
      const existing = byPath.get(path);
      if (existing) {
        if (!existing.secoes.includes(section.id)) existing.secoes.push(section.id);
        continue;
      }
      byPath.set(path, {
        caminho: path,
        rotulo: rotuloDaVariavel(path, labelsOfDeal),
        onde: ondePreencher(path),
        secoes: [section.id],
      });
    }
  }
  return [...byPath.values()];
}


export async function montarDocumentoDaProposta(
  db: SupabaseClient,
  organizationId: string,
  proposal: PropostaParaDocumento,
  contact: ContatoParaDocumento | null,
): Promise<DocumentoDaProposta | null> {
  if (!proposal.template_slug) return null;
  const template = await resolverModelo(db, organizationId, proposal.template_slug);
  if (!template) return null;



  const deal = await lerNegocioDoDocumento(db, organizationId, proposal.lead_id ?? null, proposal.moeda);

  const rendered = renderizarDocumento(
    template,
    montarDadosDoDocumento(proposal, contact, deal?.dados ?? null),
  );
  const edited = lerSecoesEditadas(proposal.secoes_editadas);
  const sections: SecaoDoDocumento[] = rendered.secoes.map((s) =>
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
