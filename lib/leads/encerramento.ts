/** ENCERRAR A DEMANDA — o outro lado do invariante 4 da doutrina. */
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

/** Como a demanda terminou. Não há terceira: encerrar é ganhar ou perder. */
export type DesfechoDaDemanda = "won" | "lost";

export interface EncerraDemandaInput {
  leadId: string;
  desfecho: DesfechoDaDemanda;
  /**
   * OBRIGATÓRIO em `lost` (P-03): perder sem motivo não ensina nada a ninguém.
   * Em `won` é o MOTIVO DE GANHO (issue #1536):
   */
  motivo?: string | null;
  /**
   * A razão da linha na timeline, quando o desfecho padrão ("Ganho" /
   * "Perdido — <motivo>") diria algo FALSO a quem lê.
   */
  razaoNaTimeline?: string;
  /** Acrescentado ao `payload` da linha (ex.: para onde o negócio foi). */
  payloadNaTimeline?: Record<string, unknown>;
  /** Para quem fecha SEM intenção humana (o aviso de pago do provedor): */
  travaOtimista?: boolean;
}

export interface DemandaEncerrada {
  lead: Record<string, unknown>;
  /** `true` = já estava no desfecho pedido; nada foi alterado (idempotente). */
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

function conflitoDeEstado(ctx: HandlerCtx): ApiError {
  return new ApiError(
    409,
    "state_conflict",
    undefined,
    ctx.requestId,
    traduzir("The deal changed while it was being closed.", ctx.idioma ?? "en"),
  );
}

/** Fecha o negócio movendo-o para o estágio terminal do funil. */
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
    throw conflitoDeEstado(ctx);
  }

  const colunaTerminal = input.desfecho === "won" ? "is_won" : "is_lost";
  const { data: stage, error: stErr } = await supabase
    .from("crm_stages")
    .select("id, name")
    .eq("organization_id", ctx.organization_id)
    .eq("pipeline_id", (lead as { pipeline_id: string }).pipeline_id)
    .eq(colunaTerminal, true)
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
  // O card que CHEGA à etapa de ganho/perda entra no TOPO (#3461), a mesma
  // regra da criação e do move sem posição: lê-se o PRIMEIRO da etapa.
  const { data: primeiraPosicao, error: primeiraPosicaoErr } = await supabase
    .from("crm_leads")
    .select("position_in_stage")
    .eq("organization_id", ctx.organization_id)
    .eq("stage_id", terminalStageId)
    .order("position_in_stage", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (primeiraPosicaoErr) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, primeiraPosicaoErr.message);
  }

  // Esta função é o fecho compartilhado: botão "Marcar como ganho/perdido",
  // `/win`, `/lose`, a origem do clone, `crm_close_demand` (MCP) e a ação …
  const settings = await settingsDoFunil(
    supabase,
    (lead as { pipeline_id: string }).pipeline_id,
  );
  const vereditoDeCampos = validaCamposExigidos({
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
  if (vereditoDeCampos.faltando.length > 0) {
    const recusa = recusaDeCamposObrigatorios(
      vereditoDeCampos.faltando,
      ctx.idioma,
    );
    throw new ApiError(
      422,
      recusa.codigo,
      { faltando: vereditoDeCampos.faltando },
      ctx.requestId,
      recusa.mensagem,
    );
  }
  // Sem lista cadastrada o motivo de ganho é texto livre; com lista, só o que
  // está nela passa — quem aplica é o servidor, porque para o GANHO não há …
  if (input.desfecho === "won") {
    const recusaGanho = recusaDeMotivoDoGanho({
      motivo: input.motivo,
      settingsDoFunil: settings,
      idioma: ctx.idioma,
    });
    if (recusaGanho) {
      throw new ApiError(
        422,
        recusaGanho.codigo,
        undefined,
        ctx.requestId,
        recusaGanho.mensagem,
      );
    }
  }

  const nextPosition = posicaoDeEntradaNaEtapa(
    primeiraPosicao?.position_in_stage == null ? null : Number(primeiraPosicao.position_in_stage),
  );
  const patch: Record<string, unknown> = {
    stage_id: terminalStageId,
    position_in_stage: nextPosition,
    updated_at: new Date().toISOString(),
  };
  if (input.desfecho === "lost") patch.lost_reason = input.motivo;
  // O ganho espelha a perda na MESMA escrita: `won_reason` só entra quando há
  // motivo (a coluna é nullable e sem CHECK — a obrigatoriedade é do funil …
  if (input.desfecho === "won" && input.motivo?.trim()) {
    patch.won_reason = input.motivo.trim();
  }

  const escrita = supabase
    .from("crm_leads")
    .update(patch)
    .eq("id", input.leadId)
    .eq("organization_id", ctx.organization_id);
  const { data: alcancadas, error: updErr } = input.travaOtimista
    ? await escrita.eq("status", "open").eq("stage_id", (lead as { stage_id: string }).stage_id).select("id")
    : await escrita;

  if (updErr) {
    // Rede de segurança (#917) — mesma dos outros três caminhos (arrasto, lote,
    // agente):
    const recusa = recusaDeMotivoDaPerdaPeloBanco(updErr, ctx.idioma);
    if (recusa) {
      throw new ApiError(422, recusa.codigo, undefined, ctx.requestId, recusa.mensagem);
    }
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, updErr.message);
  }
  if (input.travaOtimista && (alcancadas ?? []).length === 0) {
    throw conflitoDeEstado(ctx);
  }

  const { data: fresh } = await supabase
    .from("crm_leads")
    .select("*")
    .eq("id", input.leadId)
    .eq("organization_id", ctx.organization_id)
    .maybeSingle();
  const finalLead = (fresh ?? lead) as Record<string, unknown>;

  // `fn_crm_lead_close_on_stage` atualiza o status e o trigger de eventos grava
  // lead.won/lead.lost no event_log.
  const a = actorAuditPayload(ctx.actor);
  const eventType = input.desfecho === "won" ? "lead.won" : "lead.lost";

  // A LINHA NA TIMELINE — o que faltava. `reason` nomeia o desfecho e, na perda,
  // carrega o motivo, que é justamente o que muda a decisão de quem lê depois …
  const atividade = await emitLeadActivity(supabase, {
    organizationId: ctx.organization_id,
    leadId: input.leadId,
    contactId: (finalLead as { contact_id?: string | null }).contact_id ?? null,
    type: "demand_closed",
    sourceModule: "crm",
    sourceId: input.leadId,
    actor: ctx.actor,
    // O rótulo do tipo já diz "Demanda encerrada" na tela; o reason acrescenta o
    // DESFECHO e, na perda, o motivo — repetir o rótulo aqui deixaria a linha …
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
  if (!atividade.ok) {
    // Falha BAIXO: o negócio já fechou e prender o desfecho à timeline deixaria a
    // operação refém do registro. Mas a perda é CONTADA — nunca engolida.
    await registraFalhaDeAtividade(supabase, {
      organizationId: ctx.organization_id,
      leadId: input.leadId,
      tipo: "demand_closed",
      origem: "lib/leads/encerramento.encerraDemanda",
      erro: atividade.error,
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
