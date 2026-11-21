/**
 * LEVAR UM NEGÓCIO PARA OUTRO FUNIL — o caminho que a P-01 manda usar e que não
 * existia.
 */
import type { CreateLeadInput } from "@/lib/schemas";
import { removerProvaMetaLeadSubmitted } from "@/lib/leads/prova-meta-lead-submitted";
import { type ModoReabertura } from "@/lib/leads/reabertura";

/** O negócio de origem, como a rota o lê do banco. */
export interface OrigemParaClonar {
  id: string;
  pipeline_id: string;
  status: string;
  title: string;
  description?: string | null;
  contact_id?: string | null;
  value_cents?: number | null;
  /** O recorrente viaja com o valor único (fatia 1 da #3602). */
  recurring_value_cents?: number | null;
  recurring_period?: "monthly" | null;
  recurring_months?: number | null;
  currency?: string | null;
  owner_user_id?: string | null;
  owner_agent_id?: string | null;
  expected_close_date?: string | null;
  tags?: string[] | null;
  source?: string | null;
  custom_fields?: Record<string, unknown> | null;
  source_metadata?: Record<string, unknown> | null;
}

/** As colunas de `crm_stages` que a escolha da etapa destino precisa. */
export interface EtapaDoFunil {
  id: string;
  pipeline_id: string;
  /** `numeric` no Postgres chega como string pelo PostgREST. */
  position: number | string;
  is_won: boolean;
  is_lost: boolean;
  is_archived: boolean;
}

/**
 * A recusa de fronteira de funil (P-01), UMA string para os DOIS call sites: a
 * rota `/move` (o quadro) e o `moveLeadHandler` (IA, lote e automações).
 */
export const RECUSA_DE_TROCA_DE_FUNIL =
  "Cross-pipeline move isn't allowed. Use POST /api/v1/leads/[id]/clone to move the deal to another pipeline.";

/** Recusa da rota quando o funil de destino não existe na organização. */
export const FUNIL_DE_DESTINO_NAO_ENCONTRADO = "Destination pipeline not found.";

/** Recusa da rota quando a origem não tem onde fechar (antes de criar o clone). */
export const ORIGEM_SEM_ETAPA_DE_PERDA =
  "The source pipeline has no loss stage to close the deal.";

export interface Recusa {
  status: number;
  code: string;
  /** Texto em pt-BR — a rota traduz com `traduzir`. */
  texto: string;
}

export type ResultadoDaEtapa =
  | { ok: true; etapa: EtapaDoFunil }
  | { ok: false; status: number; code: string; texto: string };

/** As duas trocas que ESTA rota não faz. */
export function recusaTrocaDeFunil(
  origem: { pipeline_id: string; status: string },
  pipelineDestinoId: string,
  modo?: ModoReabertura,
): Recusa | null {
  if (origem.pipeline_id === pipelineDestinoId) {
    return {
      status: 422,
      code: "pipeline_unchanged",
      texto: "The deal is already in this pipeline. To change stages, use /api/v1/leads/[id]/move.",
    };
  }
  if (origem.status !== "open" && modo !== "novo_negocio") {
    return {
      status: 422,
      code: "lead_not_open",
      texto: "Only an open deal can be moved to another pipeline.",
    };
  }
  return null;
}

/** Qual etapa recebe o clone. */
export function escolheEtapaDeDestino(
  etapas: EtapaDoFunil[],
  etapaInformadaId?: string | null,
): ResultadoDaEtapa {
  const abertas = etapas.filter((etapa) => !etapa.is_archived);

  if (etapaInformadaId) {
    const encontrada = abertas.find((etapa) => etapa.id === etapaInformadaId);
    if (!encontrada) {
      return {
        ok: false,
        status: 422,
        code: "stage_pipeline_mismatch",
        texto: "The stage doesn't belong to the destination pipeline.",
      };
    }
    if (encontrada.is_won || encontrada.is_lost) {
      return {
        ok: false,
        status: 422,
        code: "stage_destino_terminal",
        texto: "The destination stage is a closing stage: choose an open stage in the pipeline.",
      };
    }
    return { ok: true, etapa: encontrada };
  }

  const inicial = abertas
    .filter((etapa) => !etapa.is_won && !etapa.is_lost)
    .sort((a, b) => Number(a.position) - Number(b.position))[0];

  if (!inicial) {
    return {
      ok: false,
      status: 422,
      code: "pipeline_without_initial_stage",
      texto: "The destination pipeline has no open stage to receive the deal.",
    };
  }
  return { ok: true, etapa: inicial };
}

/** O que o clone herda da origem — e o que ele NÃO herda. */
export function montaPayloadDoClone(
  origem: OrigemParaClonar,
  etapa: EtapaDoFunil,
): CreateLeadInput & {
  custom_fields: Record<string, unknown>;
  custom_fields_da_origem: Record<string, unknown>;
  source_metadata: Record<string, unknown>;
  dono_herdado: true;
  /** `null` para origem aberta; o id da origem quando a clonagem É a retomada. */
  retomado_de_lead_id: string | null;
} {
  const dono: { owner_user_id?: string; owner_agent_id?: string } = {};
  if (origem.owner_user_id) dono.owner_user_id = origem.owner_user_id;
  if (origem.owner_agent_id) dono.owner_agent_id = origem.owner_agent_id;

  return {
    pipeline_id: etapa.pipeline_id,
    stage_id: etapa.id,
    title: origem.title,
    description: origem.description ?? null,
    contact_id: origem.contact_id ?? null,
    value_cents: origem.value_cents ?? null,
    // O RECORRENTE vai junto (fatia 1 da #3602): trocar de funil é o caminho
    // que a P-01 manda usar, e levar só o setup deixaria metade do contrato no …
    recurring_value_cents: origem.recurring_value_cents ?? null,
    recurring_period: origem.recurring_period ?? null,
    recurring_months: origem.recurring_months ?? null,
    currency: origem.currency ?? "BRL",
    ...dono,
    // O dono é o da origem: se ele não pode mais ser dono, o clone nasce sem
    // dono em vez de a troca de funil falhar (ver `createLeadHandler`).
    dono_herdado: true,
    expected_close_date: origem.expected_close_date ?? null,
    tags: origem.tags ?? [],
    source: origem.source ?? "manual",
    custom_fields: origem.custom_fields ?? {},
    // O que já estava gravado não é julgado de novo pelo padrão do destino (#2730).
    custom_fields_da_origem: origem.custom_fields ?? {},
    source_metadata: {
      ...removerProvaMetaLeadSubmitted(origem.source_metadata),
      clonado_de: {
        lead_id: origem.id,
        pipeline_id: origem.pipeline_id,
      },
    },
    // Origem ABERTA = troca de funil de sempre (a P-01), sem cadeia nenhuma.
    retomado_de_lead_id: origem.status !== "open" ? origem.id : null,
  };
}

/** O registro que fica na origem: para onde o negócio foi. */
export function registroDoDestino(
  clone: { id?: unknown; pipeline_id?: unknown; stage_id?: unknown },
): Record<string, unknown> {
  return {
    lead_id: clone.id ?? null,
    pipeline_id: clone.pipeline_id ?? null,
    stage_id: clone.stage_id ?? null,
  };
}
