
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

import { emitLeadActivity } from "./activity-emitter";
import { diasParaReabrirPerdido, perdidoDentroDaJanela } from "./janela-do-perdido";
import { modoDeReabertura } from "./reabertura";


export interface ReaberturaDoPerdido {
  leadId: string;

  stageId: string;

  dias: number;

  etapaDaPerda: string | null;

  perdidoEm: string | null;
}


export interface DadosDaReabertura {
  organizationId: string;
  contactId: string;
  conversationId: string;

  pipelineId: string;

  stageIdDeEntrada: string;

  agora?: Date;
}


export async function reabrirPerdidoRecente(
  db: SupabaseClient,
  data: DadosDaReabertura,
): Promise<ReaberturaDoPerdido | null> {
  const { organizationId, contactId, conversationId, pipelineId } = data;
  const now = data.agora ?? new Date();


  const { data: pipeline, error: errorOfPipeline } = await db
    .from("crm_pipelines")
    .select("settings")
    .eq("organization_id", organizationId)
    .eq("id", pipelineId)
    .maybeSingle();
  if (errorOfPipeline) {
    logger.warn("[reabrir-perdido] leitura da opção do funil falhou — nasce card novo", {
      organization_id: organizationId,
      pipeline_id: pipelineId,
      error: errorOfPipeline.message.slice(0, 120),
    });
    return null;
  }

  const settings = (pipeline as { settings?: Record<string, unknown> } | null)?.settings;
  const days = diasParaReabrirPerdido(settings);
  if (days === null) return null;



  if (modoDeReabertura(settings) === "novo_negocio") return null;



  const { data: candidate, error: errorOfSearch } = await db
    .from("crm_leads")
    .select("id, stage_id, lost_from_stage_id, lost_reason, closed_at")
    .eq("organization_id", organizationId)
    .eq("contact_id", contactId)
    .eq("pipeline_id", pipelineId)
    .eq("status", "lost")
    .order("closed_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (errorOfSearch) {
    logger.warn("[reabrir-perdido] busca do perdido falhou — nasce card novo", {
      organization_id: organizationId,
      contact_id: contactId,
      pipeline_id: pipelineId,
      error: errorOfSearch.message.slice(0, 120),
    });
    return null;
  }
  if (!candidate) return null;

  const lost = candidate as {
    id: string;
    stage_id: string;
    lost_from_stage_id: string | null;
    lost_reason: string | null;
    closed_at: string | null;
  };
  if (!perdidoDentroDaJanela(lost.closed_at, days, now)) return null;



  const stageOfReturn = await stageOfReturnValid(
    db,
    organizationId,
    pipelineId,
    lost,
    data.stageIdDeEntrada,
  );



  const { data: rows, error: errorOfWriting } = await db
    .from("crm_leads")
    .update({ stage_id: stageOfReturn })
    .eq("organization_id", organizationId)
    .eq("id", lost.id)
    .eq("status", "lost")
    .select("id")
    .maybeSingle();
  if (errorOfWriting) {
    logger.warn("[reabrir-perdido] reabertura falhou — nasce card novo", {
      organization_id: organizationId,
      lead_id: lost.id,
      error: errorOfWriting.message.slice(0, 120),
    });
    return null;
  }
  if (!rows) {


    logger.info("[reabrir-perdido] o card deixou de estar perdido durante a escrita", {
      organization_id: organizationId,
      lead_id: lost.id,
    });
    return null;
  }



  const record = await emitLeadActivity(db, {
    organizationId,
    leadId: lost.id,
    contactId,
    type: "lead_reopened",


    sourceModule: "canal.ingest",
    sourceId: conversationId,
    actor: { type: "webhook_source", id: "canal-inbound" },
    reason: `lost deal reopened by the contact's message (within the ${days}-day window)`,
    payload: {
      conversation_id: conversationId,


      etapa_da_perda: lost.lost_from_stage_id ?? lost.stage_id,
      etapa_de_volta: stageOfReturn,
      perdido_em: lost.closed_at,
      lost_reason: lost.lost_reason,
      janela_dias: days,
    },
  });
  if (!record.ok) {


    logger.warn("reabrir-perdido: atividade não registrada", {
      organization_id: organizationId,
      lead_id: lost.id,
      error: record.error?.slice(0, 120),
    });
  }

  return {
    leadId: lost.id,
    stageId: stageOfReturn,
    dias: days,
    etapaDaPerda: lost.lost_from_stage_id ?? lost.stage_id,
    perdidoEm: lost.closed_at,
  };
}


async function stageOfReturnValid(
  db: SupabaseClient,
  organizationId: string,
  pipelineId: string,
  lost: { lost_from_stage_id: string | null },
  stageOfEntry: string,
): Promise<string> {
  if (lost.lost_from_stage_id) {
    const { data: stage } = await db
      .from("crm_stages")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("pipeline_id", pipelineId)
      .eq("id", lost.lost_from_stage_id)
      .eq("is_archived", false)
      .eq("is_won", false)
      .eq("is_lost", false)
      .maybeSingle();
    if (stage?.id) return stage.id as string;
  }
  return stageOfEntry;
}
