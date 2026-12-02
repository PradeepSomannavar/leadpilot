
import type { CreateLeadInput } from "@/lib/schemas";
import { removerProvaMetaLeadSubmitted } from "@/lib/leads/prova-meta-lead-submitted";
import { type ModoReabertura } from "@/lib/leads/reabertura";


export interface OrigemParaClonar {
  id: string;
  pipeline_id: string;
  status: string;
  title: string;
  description?: string | null;
  contact_id?: string | null;
  value_cents?: number | null;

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


export interface EtapaDoFunil {
  id: string;
  pipeline_id: string;

  position: number | string;
  is_won: boolean;
  is_lost: boolean;
  is_archived: boolean;
}


export const RECUSA_DE_TROCA_DE_FUNIL =
  "Cross-pipeline move isn't allowed. Use POST /api/v1/leads/[id]/clone to move the deal to another pipeline.";


export const FUNIL_DE_DESTINO_NAO_ENCONTRADO = "Destination pipeline not found.";


export const ORIGEM_SEM_ETAPA_DE_PERDA =
  "The source pipeline has no loss stage to close the deal.";

export interface Recusa {
  status: number;
  code: string;

  texto: string;
}

export type ResultadoDaEtapa =
  | { ok: true; etapa: EtapaDoFunil }
  | { ok: false; status: number; code: string; texto: string };


export function recusaTrocaDeFunil(
  source: { pipeline_id: string; status: string },
  pipelineDestinationId: string,
  mode?: ModoReabertura,
): Recusa | null {
  if (source.pipeline_id === pipelineDestinationId) {
    return {
      status: 422,
      code: "pipeline_unchanged",
      texto: "The deal is already in this pipeline. To change stages, use /api/v1/leads/[id]/move.",
    };
  }
  if (source.status !== "open" && mode !== "novo_negocio") {
    return {
      status: 422,
      code: "lead_not_open",
      texto: "Only an open deal can be moved to another pipeline.",
    };
  }
  return null;
}


export function escolheEtapaDeDestino(
  stages: EtapaDoFunil[],
  stageProvidedId?: string | null,
): ResultadoDaEtapa {
  const open = stages.filter((stage) => !stage.is_archived);

  if (stageProvidedId) {
    const found = open.find((stage) => stage.id === stageProvidedId);
    if (!found) {
      return {
        ok: false,
        status: 422,
        code: "stage_pipeline_mismatch",
        texto: "The stage doesn't belong to the destination pipeline.",
      };
    }
    if (found.is_won || found.is_lost) {
      return {
        ok: false,
        status: 422,
        code: "stage_destino_terminal",
        texto: "The destination stage is a closing stage: choose an open stage in the pipeline.",
      };
    }
    return { ok: true, etapa: found };
  }

  const initial = open
    .filter((stage) => !stage.is_won && !stage.is_lost)
    .sort((a, b) => Number(a.position) - Number(b.position))[0];

  if (!initial) {
    return {
      ok: false,
      status: 422,
      code: "pipeline_without_initial_stage",
      texto: "The destination pipeline has no open stage to receive the deal.",
    };
  }
  return { ok: true, etapa: initial };
}


export function montaPayloadDoClone(
  source: OrigemParaClonar,
  stage: EtapaDoFunil,
): CreateLeadInput & {
  custom_fields: Record<string, unknown>;
  custom_fields_da_origem: Record<string, unknown>;
  source_metadata: Record<string, unknown>;
  dono_herdado: true;

  retomado_de_lead_id: string | null;
} {
  const owner: { owner_user_id?: string; owner_agent_id?: string } = {};
  if (source.owner_user_id) owner.owner_user_id = source.owner_user_id;
  if (source.owner_agent_id) owner.owner_agent_id = source.owner_agent_id;

  return {
    pipeline_id: stage.pipeline_id,
    stage_id: stage.id,
    title: source.title,
    description: source.description ?? null,
    contact_id: source.contact_id ?? null,
    value_cents: source.value_cents ?? null,


    recurring_value_cents: source.recurring_value_cents ?? null,
    recurring_period: source.recurring_period ?? null,
    recurring_months: source.recurring_months ?? null,
    currency: source.currency ?? "BRL",
    ...owner,


    dono_herdado: true,
    expected_close_date: source.expected_close_date ?? null,
    tags: source.tags ?? [],
    source: source.source ?? "manual",
    custom_fields: source.custom_fields ?? {},

    custom_fields_da_origem: source.custom_fields ?? {},
    source_metadata: {
      ...removerProvaMetaLeadSubmitted(source.source_metadata),
      clonado_de: {
        lead_id: source.id,
        pipeline_id: source.pipeline_id,
      },
    },

    retomado_de_lead_id: source.status !== "open" ? source.id : null,
  };
}


export function registroDoDestino(
  clone: { id?: unknown; pipeline_id?: unknown; stage_id?: unknown },
): Record<string, unknown> {
  return {
    lead_id: clone.id ?? null,
    pipeline_id: clone.pipeline_id ?? null,
    stage_id: clone.stage_id ?? null,
  };
}
