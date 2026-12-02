
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Actor, HandlerCtx } from "@/lib/api/handlers/types";
import { ApiError } from "@/lib/api/types";
import { audit } from "@/lib/audit";
import { traduzir } from "@/lib/i18n/dicionario";
import { posicaoDeEntradaNaEtapa } from "@/lib/kanban/entrada-na-etapa";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { registraFalhaDeAtividade } from "@/lib/leads/activity-write-failure";
import {
  camposComAnexo,
  recusaDeCamposObrigatorios,
  recusaDeMotivoDoGanho,
  settingsDoFunil,
  validaCamposExigidos,
} from "@/lib/leads/campos-exigidos";
import {
  razaoDaPerdaNaTimeline,
  recusaDeMotivoDaPerdaPeloBanco,
} from "@/lib/leads/motivo-da-perda";


export type DesfechoDaDemanda = "won" | "lost";

export interface EncerraDemandaInput {
  leadId: string;
  desfecho: DesfechoDaDemanda;

  motivo?: string | null;

  razaoNaTimeline?: string;

  payloadNaTimeline?: Record<string, unknown>;

  travaOtimista?: boolean;
}

export interface DemandaEncerrada {
  lead: Record<string, unknown>;

  jaEstava: boolean;
}

function actorAuditPayload(actor: Actor): {
  actorUserId: string | null;
  metadataActor: Record<string, unknown>;
} {
  if (actor.type === "user") {
    return { actorUserId: actor.id, metadataActor: { actor_type: "user" } };
  }
  return {
    actorUserId: null,
    metadataActor: { actor_type: actor.type, actor_id: actor.id },
  };
}

function conflictOfState(ctx: HandlerCtx): ApiError {
  return new ApiError(
    409,
    "state_conflict",
    undefined,
    ctx.requestId,
    traduzir("The deal changed while it was being closed.", ctx.idioma ?? "en"),
  );
}


export async function encerraDemanda(
  supabase: SupabaseClient,
  ctx: HandlerCtx,
  input: EncerraDemandaInput,
): Promise<DemandaEncerrada> {
  if (input.desfecho === "lost" && !input.motivo?.trim()) {
    throw new ApiError(
      422,
      "validation_failed",
      undefined,
      ctx.requestId,
      traduzir("Provide the reason for the loss.", ctx.idioma ?? "en"),
    );
  }

  const { data: lead, error: selErr } = await supabase
    .from("crm_leads")
    .select("*")
    .eq("id", input.leadId)
    .eq("organization_id", ctx.organization_id)
    .maybeSingle();

  if (selErr) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, selErr.message);
  }
  if (!lead) {
    throw new ApiError(
      404,
      "not_found",
      undefined,
      ctx.requestId,
      traduzir("Lead not found.", ctx.idioma ?? "en"),
    );
  }

  if ((lead as { status: string }).status === input.desfecho) {
    return { lead: lead as Record<string, unknown>, jaEstava: true };
  }
  if (input.travaOtimista && (lead as { status: string }).status !== "open") {
    throw conflictOfState(ctx);
  }

  const columnTerminal = input.desfecho === "won" ? "is_won" : "is_lost";
  const { data: stage, error: stErr } = await supabase
    .from("crm_stages")
    .select("id, name")
    .eq("organization_id", ctx.organization_id)
    .eq("pipeline_id", (lead as { pipeline_id: string }).pipeline_id)
    .eq(columnTerminal, true)
    .eq("is_archived", false)
    .order("position", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (stErr) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, stErr.message);
  }
  if (!stage) {
    throw new ApiError(
      422,
      input.desfecho === "won" ? "pipeline_no_won_stage" : "pipeline_no_lost_stage",
      undefined,
      ctx.requestId,
      traduzir(
        input.desfecho === "won"
          ? "Pipeline doesn't have a closing stage for won deals."
          : "Pipeline doesn't have a closing stage for lost deals.",
        ctx.idioma ?? "en",
      ),
    );
  }

  const terminalStageId = (stage as { id: string }).id;


  const { data: firstPosition, error: firstPositionErr } = await supabase
    .from("crm_leads")
    .select("position_in_stage")
    .eq("organization_id", ctx.organization_id)
    .eq("stage_id", terminalStageId)
    .order("position_in_stage", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (firstPositionErr) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, firstPositionErr.message);
  }



  const settings = await settingsDoFunil(
    supabase,
    (lead as { pipeline_id: string }).pipeline_id,
  );
  const verdictOfFields = validaCamposExigidos({
    lead: lead as Record<string, unknown>,
    settingsDoFunil: settings,
    camposComAnexo: await camposComAnexo(
      supabase,
      settings,
      ctx.organization_id,
      (lead as { id: string }).id,
    ),
    destino: { stageId: stage.id, desfecho: input.desfecho },
    motivoDeGanho: input.desfecho === "won" ? input.motivo ?? null : null,
  });
  if (verdictOfFields.faltando.length > 0) {
    const rejection = recusaDeCamposObrigatorios(
      verdictOfFields.faltando,
      ctx.idioma,
    );
    throw new ApiError(
      422,
      rejection.codigo,
      { faltando: verdictOfFields.faltando },
      ctx.requestId,
      rejection.mensagem,
    );
  }


  if (input.desfecho === "won") {
    const rejectionWon = recusaDeMotivoDoGanho({
      motivo: input.motivo,
      settingsDoFunil: settings,
      idioma: ctx.idioma,
    });
    if (rejectionWon) {
      throw new ApiError(
        422,
        rejectionWon.codigo,
        undefined,
        ctx.requestId,
        rejectionWon.mensagem,
      );
    }
  }

  const nextPosition = posicaoDeEntradaNaEtapa(
    firstPosition?.position_in_stage == null ? null : Number(firstPosition.position_in_stage),
  );
  const patch: Record<string, unknown> = {
    stage_id: terminalStageId,
    position_in_stage: nextPosition,
    updated_at: new Date().toISOString(),
  };
  if (input.desfecho === "lost") patch.lost_reason = input.motivo;


  if (input.desfecho === "won" && input.motivo?.trim()) {
    patch.won_reason = input.motivo.trim();
  }

  const writing = supabase
    .from("crm_leads")
    .update(patch)
    .eq("id", input.leadId)
    .eq("organization_id", ctx.organization_id);
  const { data: reached, error: updErr } = input.travaOtimista
    ? await writing.eq("status", "open").eq("stage_id", (lead as { stage_id: string }).stage_id).select("id")
    : await writing;

  if (updErr) {


    const rejection = recusaDeMotivoDaPerdaPeloBanco(updErr, ctx.idioma);
    if (rejection) {
      throw new ApiError(422, rejection.codigo, undefined, ctx.requestId, rejection.mensagem);
    }
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, updErr.message);
  }
  if (input.travaOtimista && (reached ?? []).length === 0) {
    throw conflictOfState(ctx);
  }

  const { data: fresh } = await supabase
    .from("crm_leads")
    .select("*")
    .eq("id", input.leadId)
    .eq("organization_id", ctx.organization_id)
    .maybeSingle();
  const finalLead = (fresh ?? lead) as Record<string, unknown>;

  const a = actorAuditPayload(ctx.actor);
  const eventType = input.desfecho === "won" ? "lead.won" : "lead.lost";



  const activity = await emitLeadActivity(supabase, {
    organizationId: ctx.organization_id,
    leadId: input.leadId,
    contactId: (finalLead as { contact_id?: string | null }).contact_id ?? null,
    type: "demand_closed",
    sourceModule: "crm",
    sourceId: input.leadId,
    actor: ctx.actor,


    reason:
      input.razaoNaTimeline ??
      (input.desfecho === "won" ? "Won" : razaoDaPerdaNaTimeline(input.motivo ?? "")),
    payload: {
      ...(input.payloadNaTimeline ?? {}),
      desfecho: input.desfecho,
      from_stage_id: (lead as { stage_id: string }).stage_id,
      to_stage_id: (stage as { id: string }).id,
    },
  });
  if (!activity.ok) {


    await registraFalhaDeAtividade(supabase, {
      organizationId: ctx.organization_id,
      leadId: input.leadId,
      tipo: "demand_closed",
      origem: "lib/leads/encerramento.encerraDemanda",
      erro: activity.error,
      requestId: ctx.requestId,
    });
  }

  await audit({
    action: eventType,
    actorUserId: a.actorUserId,
    organizationId: ctx.organization_id,
    resourceType: "crm_lead",
    resourceId: input.leadId,
    requestId: ctx.requestId,
    metadata: {
      ...a.metadataActor,
      from_stage_id: (lead as { stage_id: string }).stage_id,
      to_stage_id: (stage as { id: string }).id,
      ...(input.desfecho === "lost" ? { lost_reason: input.motivo } : {}),
      ...(input.desfecho === "won" && input.motivo?.trim()
        ? { won_reason: input.motivo.trim() }
        : {}),
    },
  });

  return { lead: finalLead, jaEstava: false };
}
