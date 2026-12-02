import { StaleServiceBoundaryError, type ServiceBoundary } from "@/lib/atendimento/fronteira";
import { assertServiceBoundarySupabase, observeServiceOrigin } from "@/lib/atendimento/origem";
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { lerPosicaoDeEntrada } from "@/lib/leads/posicao-de-entrada";
import { emitLeadActivity, stageChangeReason } from "@/lib/leads/activity-emitter";
import { registraFalhaDeAtividade } from "@/lib/leads/activity-write-failure";
import {
  camposComAnexo,
  recusaDeCamposObrigatorios,
  settingsDoFunil,
  validaCamposExigidos,
} from "@/lib/leads/campos-exigidos";


export const SLUG_ETAPA_HANDOFF = "chamar-humano";

export interface ResultadoDoMovimentoDeHandoff {
  moveu: boolean;
  motivo:
    | "movido"
    | "sem_etapa_de_handoff"
    | "ja_esta_la"
    | "lead_nao_encontrado"
    | "lead_fechado"
    | "conflito_humano"

    | "campos_obrigatorios"
    | "falha_de_escrita"
    | "indisponivel";

  detalhe?: string;
}

export async function moverLeadParaEtapaDeHandoff(
  admin: SupabaseClient,
  input: {
    organizationId: string;
    leadId: string;

    reason: string;
    serviceBoundary?: ServiceBoundary;
  },
): Promise<ResultadoDoMovimentoDeHandoff> {
  const { data: lead, error: errorLead } = await admin
    .from("crm_leads")


    .select("id, pipeline_id, stage_id, contact_id, status, custom_fields, won_reason")
    .eq("id", input.leadId)
    .eq("organization_id", input.organizationId)
    .maybeSingle();
  if (errorLead) {
    logger.warn("[handoff-stage-move] leitura do lead falhou", {
      lead_id: input.leadId,
      organization_id: input.organizationId,
      error: errorLead.message,
    });
    return { moveu: false, motivo: "indisponivel" };
  }
  if (!lead) {
    return { moveu: false, motivo: "lead_nao_encontrado" };
  }
  const leadRow = lead as {
    id: string;
    pipeline_id: string;
    stage_id: string;
    contact_id: string | null;
    status: string;
    custom_fields: Record<string, unknown> | null;
    won_reason: string | null;
  };



  if (leadRow.status !== "open") {
    return { moveu: false, motivo: "lead_fechado" };
  }

  const { data: stageData, error: errorStage } = await admin
    .from("crm_stages")
    .select("id, name, is_won, is_lost")
    .eq("pipeline_id", leadRow.pipeline_id)
    .eq("slug", SLUG_ETAPA_HANDOFF)
    .eq("is_archived", false)
    .maybeSingle();
  if (errorStage) {
    logger.warn("[handoff-stage-move] leitura da etapa de handoff falhou", {
      lead_id: leadRow.id,
      organization_id: input.organizationId,
      error: errorStage.message,
    });
    return { moveu: false, motivo: "indisponivel" };
  }
  let stage = stageData;
  if (!stage && SLUG_ETAPA_HANDOFF.includes("-")) {
    const { data: stageLegacy, error: errorLegacy } = await admin
      .from("crm_stages")
      .select("id, name, is_won, is_lost")
      .eq("pipeline_id", leadRow.pipeline_id)
      .eq("slug", SLUG_ETAPA_HANDOFF.replace(/-/g, "_"))
      .eq("is_archived", false)
      .maybeSingle();
    if (errorLegacy) {
      logger.warn("[handoff-stage-move] leitura da etapa de handoff (slug legado) falhou", {
        lead_id: leadRow.id,
        organization_id: input.organizationId,
        error: errorLegacy.message,
      });
      return { moveu: false, motivo: "indisponivel" };
    }
    if (stageLegacy) {
      stage = stageLegacy;
    }
  }
  if (!stage) {
    return { moveu: false, motivo: "sem_etapa_de_handoff" };
  }
  const stageRow = stage as {
    id: string;
    name: string;
    is_won?: boolean | null;
    is_lost?: boolean | null;
  };

  if (leadRow.stage_id === stageRow.id) {
    return { moveu: false, motivo: "ja_esta_la" };
  }



  const settings = await settingsDoFunil(admin, leadRow.pipeline_id);
  const verdictOfFields = validaCamposExigidos({
    lead: leadRow as unknown as Record<string, unknown>,
    settingsDoFunil: settings,
    camposComAnexo: await camposComAnexo(admin, settings, input.organizationId, leadRow.id),
    destino: {
      stageId: stageRow.id,
      desfecho: stageRow.is_won ? "won" : stageRow.is_lost ? "lost" : null,
    },
  });
  if (verdictOfFields.faltando.length > 0) {
    const detail = recusaDeCamposObrigatorios(verdictOfFields.faltando, null).mensagem;

    logger.warn("[handoff-stage-move] etapa exige campos; card não movido", {
      lead_id: leadRow.id,
      organization_id: input.organizationId,
      detalhe: detail,
    });
    return { moveu: false, motivo: "campos_obrigatorios", detalhe: detail };
  }



  const { data: source } = await admin
    .from("crm_stages")
    .select("name")
    .eq("id", leadRow.stage_id)
    .maybeSingle();

  if (input.serviceBoundary) {
    if (input.serviceBoundary.organization_id !== input.organizationId || input.serviceBoundary.contact_id !== leadRow.contact_id) throw new StaleServiceBoundaryError();
    await assertServiceBoundarySupabase(admin, input.serviceBoundary);
  }
  const serviceOrigin = input.serviceBoundary
    ? { kind: "continuation" as const, boundary: input.serviceBoundary }
    : await observeServiceOrigin(admin, input.organizationId, leadRow.contact_id);
  const position = await lerPosicaoDeEntrada(admin, input.organizationId, stageRow.id);
  const { data: updated, error: errorUpdate } = await admin
    .from("crm_leads")
    .update({ stage_id: stageRow.id, ...(position === null ? {} : { position_in_stage: position }) })
    .eq("id", leadRow.id)
    // Trava otimista pelo estágio de ORIGEM: se um humano moveu o card entre a
    // leitura e a escrita, a decisão dele vence.
    .eq("stage_id", leadRow.stage_id)
    .select("id");
  if (errorUpdate) {
    logger.warn("[handoff-stage-move] update de stage_id falhou", {
      lead_id: leadRow.id,
      organization_id: input.organizationId,
      error: errorUpdate.message,
    });
    return { moveu: false, motivo: "falha_de_escrita" };
  }
  if ((updated ?? []).length === 0) {
    return { moveu: false, motivo: "conflito_humano" };
  }

  const activity = await emitLeadActivity(admin, {
    organizationId: input.organizationId,
    leadId: leadRow.id,
    contactId: leadRow.contact_id,
    type: "stage_changed",
    sourceModule: "ai",
    sourceId: leadRow.id,
    actor: { type: "webhook_source", id: "handoff-orchestrator" },
    reason: stageChangeReason((source as { name: string } | null)?.name ?? null, stageRow.name),
    payload: { motivo_do_handoff: input.reason, de: leadRow.stage_id, para: stageRow.id },
  });
  if (!activity.ok) {
    await registraFalhaDeAtividade(admin, {
      organizationId: input.organizationId,
      leadId: leadRow.id,
      tipo: "stage_changed",
      origem: "lib/leads/handoff-stage-move",
      erro: activity.error,
    });
  }



  const { error: errorEvent } = await admin.rpc("emit_event" as never, {
    p_event_type: "lead.stage_changed",
    p_entity_kind: "crm_lead",
    p_entity_id: leadRow.id,
    p_payload: {
      service_origin: serviceOrigin,
      pipeline_id: leadRow.pipeline_id,
      from_stage_id: leadRow.stage_id,
      to_stage_id: stageRow.id,
      status: leadRow.status,
    },
    p_metadata: { actor_kind: "system", source: "handoff-stage-move", motivo_do_handoff: input.reason },
    p_organization_id: input.organizationId,
  } as never);
  if (errorEvent) {
    logger.error("[handoff-stage-move] emit_event lead.stage_changed falhou", {
      lead_id: leadRow.id,
      organization_id: input.organizationId,
      error: (errorEvent as { message?: string }).message ?? String(errorEvent),
    });
  }

  return { moveu: true, motivo: "movido" };
}
