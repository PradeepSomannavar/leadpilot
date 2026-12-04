import { observeServiceOrigin } from "@/lib/atendimento/origem";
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
import type { Transition } from "@/lib/agenda/laco";


export const SLUG_ETAPA_POR_TRANSICAO: Partial<Record<Transition, string>> = {
  pending: "agendamento-solicitado",
  confirmed: "agendado",
};

export interface ResultadoDoMovimentoDeAgendamento {
  moveu: boolean;
  motivo:
    | "movido"
    | "transicao_nao_mapeada"
    | "sem_etapa_mapeada"
    | "ja_esta_la"
    | "lead_nao_encontrado"
    | "lead_fechado"
    | "conflito_humano"

    | "campos_obrigatorios"
    | "falha_de_escrita"
    | "indisponivel";

  detalhe?: string;
}

export async function moverLeadParaEtapaDeAgendamento(
  admin: SupabaseClient,
  input: {
    organizationId: string;
    leadId: string;
    transicao: Transition;
  },
): Promise<ResultadoDoMovimentoDeAgendamento> {
  const slugTarget = SLUG_ETAPA_POR_TRANSICAO[input.transicao];
  if (!slugTarget) {
    return { moveu: false, motivo: "transicao_nao_mapeada" };
  }

  const { data: lead, error: errorLead } = await admin
    .from("crm_leads")


    .select("id, pipeline_id, stage_id, contact_id, status, custom_fields, won_reason")
    .eq("id", input.leadId)
    .eq("organization_id", input.organizationId)
    .maybeSingle();
  if (errorLead) {
    logger.warn("[appointment-stage-move] leitura do lead falhou", {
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
    .eq("slug", slugTarget)
    .eq("is_archived", false)
    .maybeSingle();
  if (errorStage) {
    logger.warn("[appointment-stage-move] leitura da etapa alvo falhou", {
      lead_id: leadRow.id,
      organization_id: input.organizationId,
      error: errorStage.message,
    });
    return { moveu: false, motivo: "indisponivel" };
  }
  let stage = stageData;
  if (!stage && slugTarget.includes("-")) {
    const { data: stageLegacy, error: errorLegacy } = await admin
      .from("crm_stages")
      .select("id, name, is_won, is_lost")
      .eq("pipeline_id", leadRow.pipeline_id)
      .eq("slug", slugTarget.replace(/-/g, "_"))
      .eq("is_archived", false)
      .maybeSingle();
    if (errorLegacy) {
      logger.warn("[appointment-stage-move] leitura da etapa alvo (slug legado) falhou", {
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
    return { moveu: false, motivo: "sem_etapa_mapeada" };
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

    logger.warn("[appointment-stage-move] etapa exige campos; card não movido", {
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

  const serviceOrigin = await observeServiceOrigin(admin, input.organizationId, leadRow.contact_id);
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
    logger.warn("[appointment-stage-move] update de stage_id falhou", {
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
    sourceModule: "agenda",
    sourceId: leadRow.id,
    actor: { type: "webhook_source", id: "appointment-stage-move" },
    reason: stageChangeReason((source as { name: string } | null)?.name ?? null, stageRow.name),
    payload: { motivo_do_movimento: `agendamento:${input.transicao}`, de: leadRow.stage_id, para: stageRow.id },
  });
  if (!activity.ok) {
    await registraFalhaDeAtividade(admin, {
      organizationId: input.organizationId,
      leadId: leadRow.id,
      tipo: "stage_changed",
      origem: "lib/leads/appointment-stage-move",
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
    p_metadata: { actor_kind: "system", source: "appointment-stage-move", transicao: input.transicao },
    p_organization_id: input.organizationId,
  } as never);
  if (errorEvent) {
    logger.error("[appointment-stage-move] emit_event lead.stage_changed falhou", {
      lead_id: leadRow.id,
      organization_id: input.organizationId,
      error: (errorEvent as { message?: string }).message ?? String(errorEvent),
    });
  }

  return { moveu: true, motivo: "movido" };
}
