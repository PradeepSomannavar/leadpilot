
import type { SupabaseClient } from "@supabase/supabase-js";

import { FILTRO_VAZIO, filtroDeAudienciaSchema, type FiltroDeAudiencia } from "./audiencia";
import type { TemplateContract } from "@/lib/channels/meta/template-contract";

import {
  buscarCandidatos,
  contatosJaEmCampanha,
  contatosQueRecusaramMarketingNaPlataforma,
} from "./consulta-de-audiencia";
import { hashDoEndereco, hashesExcluidos } from "./exclusoes";
import {
  classificarAudiencia,
  contarExclusoes,
  normalizarEmail,
  type CanalDaAudiencia,
  type CandidatoDaAudiencia,
} from "./elegibilidade";
import {
  camposDoNegocioUsados,
  resolverValoresDaCampanha,
  textoDoModeloParaAConversa,
  type VariaveisDaCampanha,
} from "./modelo";
import type { DefinicaoDoModelo } from "./modelo-da-conexao";
import { renderizar } from "./renderizador";
import type { MotivoDeExclusao } from "./tipos";


export interface ModeloPreparado {
  definicao: DefinicaoDoModelo;
  contrato: TemplateContract;
  variaveis: VariaveisDaCampanha;
}

export interface ResumoDoSnapshot {
  total: number;
  elegiveis: number;
  excluidos: number;
  motivos: Partial<Record<MotivoDeExclusao, number>>;
}


const INSERT_BATCH = 500;


export async function preverAudiencia(
  admin: SupabaseClient,
  entry: {
    organizationId: string;
    filtro: FiltroDeAudiencia;
    corpo: string;
    agora: Date;

    campanhaId?: string;
    modelo?: ModeloPreparado;

    canal?: CanalDaAudiencia;
  },
): Promise<
  ResumoDoSnapshot & {

    truncado: boolean;
    amostra: Array<{ nome: string | null; motivo: MotivoDeExclusao | null }>;
  }
> {
  const { linhas: rows, truncado: truncated } = await classify(admin, entry);
  const eligible = rows.filter((l) => l.elegivel).length;
  return {
    total: rows.length,
    elegiveis: eligible,
    excluidos: rows.length - eligible,
    motivos: contarExclusoes(rows),
    truncado: truncated,


    amostra: rows.slice(0, 20).map((l) => ({ nome: l.candidato.nome, motivo: l.motivo })),
  };
}

async function classify(
  admin: SupabaseClient,
  entry: {
    organizationId: string;
    filtro: FiltroDeAudiencia;
    corpo: string;
    agora: Date;
    campanhaId?: string;
    modelo?: ModeloPreparado;
    canal?: CanalDaAudiencia;
  },
): Promise<{
  linhas: ReturnType<typeof classificarAudiencia>;
  truncado: boolean;

  valoresDoModelo: Map<string, Record<string, string>>;
}> {
  const template = entry.modelo;
  const { candidatos: read, truncado: truncated } = await buscarCandidatos(admin, {
    organizationId: entry.organizationId,
    filtro: entry.filtro,
    agora: entry.agora,
    corpo: template ? "" : entry.corpo,
    lerCamposDoNegocio: template ? camposDoNegocioUsados(template.variaveis).length > 0 : false,
  });


  const refusedInPlatform = template
    ? await contatosQueRecusaramMarketingNaPlataforma(admin, entry.organizationId)
    : new Set<string>();
  const candidates = refusedInPlatform.size
    ? read.map((c) => (refusedInPlatform.has(c.contactId) ? { ...c, recusouMarketing: true } : c))
    : read;
  const alreadyAtCampaign = await contatosJaEmCampanha(
    admin,
    entry.organizationId,
    entry.campanhaId,
  );
  const suppressed = await hashesExcluidos(admin, entry.organizationId);
  const templateValues = new Map<string, Record<string, string>>();
  return {
    linhas: classificarAudiencia(candidates, {
      excluidosAMao: new Set(entry.filtro.excluir_contatos),
      jaEmCampanha: alreadyAtCampaign,
      suprimidos: suppressed,
      hashDoEndereco,
      canal: entry.canal ?? "whatsapp",
      renderizar: template
        ? (c: CandidatoDaAudiencia) => {
            const r = resolverValoresDaCampanha(template.contrato, template.variaveis, {
              nomeDoContato: c.nome,
              camposDoNegocio: (c.lead ?? {}) as Record<string, unknown>,
            });
            if (!r.ok) return { texto: "", faltando: r.problemas };
            templateValues.set(c.contactId, r.values);
            return { texto: textoDoModeloParaAConversa(template.definicao, r.values), faltando: [] };
          }
        :

          (c: CandidatoDaAudiencia) => {
            const r = renderizar(entry.corpo, { nome: c.nome, lead: c.lead, contato: c.contato });
            return { texto: r.texto, faltando: r.faltando };
          },
    }),
    truncado: truncated,
    valoresDoModelo: templateValues,
  };
}


export async function prepararCampanha(
  admin: SupabaseClient,
  entry: {
    campanhaId: string;
    organizationId: string;
    filtro: unknown;
    corpo: string;
    contentVersion: number;
    agora: Date;
    modelo?: ModeloPreparado;

    canal?: CanalDaAudiencia;
  },
): Promise<ResumoDoSnapshot> {
  const filter = filtroDeAudienciaSchema.safeParse(entry.filtro);
  if (!filter.success) {
    throw new Error(`Invalid audience filter: ${filter.error.issues[0]?.message ?? "no criterion"}`);
  }

  const { linhas: rows, valoresDoModelo: templateValues } = await classify(admin, {
    organizationId: entry.organizationId,
    filtro: filter.data,
    corpo: entry.corpo,
    agora: entry.agora,
    campanhaId: entry.campanhaId,
    ...(entry.modelo ? { modelo: entry.modelo } : {}),
    ...(entry.canal ? { canal: entry.canal } : {}),
  });



  const { error: errorCleanup } = await admin
    .from("campaign_recipients")
    .delete()
    .eq("organization_id", entry.organizationId)
    .eq("campaign_id", entry.campanhaId);
  if (errorCleanup) throw new Error(`preparation: cleanup — ${errorCleanup.message}`);

  const nowIso = entry.agora.toISOString();
  const records = rows.map((l) => ({
    organization_id: entry.organizationId,
    campaign_id: entry.campanhaId,
    contact_id: l.candidato.contactId,


    // Endereço só de quem vai receber: o excluído não precisa dele, e guardar
    // telefone que ninguém vai usar é PII sem finalidade.
    recipient_address: l.elegivel
      ? entry.canal === "email"
        ? normalizarEmail(l.candidato.email)
        : l.candidato.telefone
      : null,
    status: l.elegivel ? "pending" : "skipped",
    eligibility_status: l.elegivel ? "eligible" : "excluded",
    exclusion_reason: l.motivo,
    rendered_body: l.corpo,
    content_version: entry.contentVersion,


    variables: templateValues.has(l.candidato.contactId)
      ? { nome: l.candidato.nome, modelo: templateValues.get(l.candidato.contactId) }
      : { nome: l.candidato.nome },
    cancelled_at: null,
    created_at: nowIso,
  }));

  for (let i = 0; i < records.length; i += INSERT_BATCH) {
    const { error } = await admin
      .from("campaign_recipients")
      .insert(records.slice(i, i + INSERT_BATCH));
    if (error) throw new Error(`preparation: write — ${error.message}`);
  }

  const eligible = rows.filter((l) => l.elegivel).length;
  return {
    total: rows.length,
    elegiveis: eligible,
    excluidos: rows.length - eligible,
    motivos: contarExclusoes(rows),
  };
}


export function filtroGuardado(value: unknown): FiltroDeAudiencia {
  const r = filtroDeAudienciaSchema.safeParse(value);
  return r.success ? r.data : FILTRO_VAZIO;
}
