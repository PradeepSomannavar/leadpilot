import { originFromAutomationEvent } from "@/lib/atendimento/origem-automacao";

import { registerAction } from "@/lib/automation/actions";
import { markerInheritedFromEvent } from "@/lib/automation/parada-no-assistido";
import { errorMessage } from "@/lib/automation/actions/erro-legivel";
import { ApiError } from "@/lib/api/types";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { createLeadHandler, moveLeadHandler } from "@/app/api/v1/leads/_handler";
import {
  escolheEtapaDeDestino,
  type EtapaDoFunil,
  type OrigemParaClonar,
} from "@/lib/leads/clonar-para-funil";
import { criarCloneNoFunil } from "@/lib/leads/clone-com-anexos";


import { COLUNAS_DA_ORIGEM, transfereParaOFunil } from "@/lib/leads/transfere-para-o-funil";


import { negocioAbertoDoContato } from "@/lib/leads/negocio-aberto-do-contato";


const REASON_OF_AUTOMATION = "Moved to another pipeline by the automation";

async function execute(ctx: ActionCtx, config: Record<string, unknown>): Promise<ActionResultDetail> {
  const pipelineId = typeof config.pipeline_id === "string" ? config.pipeline_id : null;
  const stageId = typeof config.stage_id === "string" ? config.stage_id : null;
  if (!pipelineId || !stageId) {
    return { type: "create_or_move_lead", status: "failed", error: "missing_config" };
  }


  const reasonOfLoss = typeof config.lost_reason === "string" ? config.lost_reason.trim() : "";

  const handlerCtx: HandlerCtx = {
    organization_id: ctx.organizationId,


    actor: { type: "webhook_source", id: ctx.ruleId, ...markerInheritedFromEvent(ctx.event) },
    requestId: `rule:${ctx.ruleId}`,
  };


  const lead = ctx.context.lead as OrigemParaClonar | undefined;
  const contact = ctx.context.contact as
    | { id: string; name?: string | null; display_name?: string | null; phone_number?: string | null }
    | undefined;



  const contactId = contact?.id ?? lead?.contact_id ?? undefined;
  handlerCtx.serviceOrigin = contactId
    ? (await originFromAutomationEvent(ctx, contactId)) ?? { kind: "unavailable", reason: "origin_capture_failed" }
    : { kind: "unavailable", reason: "origin_capture_failed" };

  try {
    if (lead) {
      if (lead.pipeline_id !== pipelineId) {


        if (ctx.event?.event_type === "lead.tag_added") {


          if (lead.id !== ctx.event.entity_id) {
            return {
              type: "create_or_move_lead",
              status: "failed",
              error: "lead_already_transferred_in_event",
            };
          }
          const transfer = await transfereParaOFunil(ctx.admin, ctx.organizationId, handlerCtx, lead, pipelineId, stageId, REASON_OF_AUTOMATION);
          if (!transfer.ok) {
            return { type: "create_or_move_lead", status: "failed", error: transfer.error };
          }

          publishInContext(ctx, transfer.clone, contactId);
          return {
            type: "create_or_move_lead",
            status: "success",
            detail: {
              transferido: String(transfer.clone.id ?? ""),
              origem: lead.id,
              anexos: transfer.anexos.copiados,
              ...(transfer.anexos.falhas > 0
                ? { anexos_com_falha: transfer.anexos.falhas }
                : {}),
            },
          };
        }



        if (ctx.event?.event_type === "lead.won") {

          if (typeof ctx.event.entity_id === "string" && ctx.event.entity_id !== lead.id) {
            return {
              type: "create_or_move_lead",
              status: "failed",
              error: "lead_already_transferred_in_event",
            };
          }

          const { data: stages, error: stagesErr } = await ctx.admin
            .from("crm_stages")
            .select("id, pipeline_id, position, is_won, is_lost, is_archived")
            .eq("organization_id", ctx.organizationId)
            .eq("pipeline_id", pipelineId)
            .eq("is_archived", false)
            .order("position", { ascending: true });
          if (stagesErr) {
            return { type: "create_or_move_lead", status: "failed", error: stagesErr.message };
          }

          const destination = escolheEtapaDeDestino((stages ?? []) as EtapaDoFunil[], stageId);
          if (!destination.ok) {
            return { type: "create_or_move_lead", status: "failed", error: destination.texto };
          }



          const { data: continuation, error: continuationErr } = await ctx.admin
            .from("crm_leads")
            .select("*")
            .eq("organization_id", ctx.organizationId)
            .eq("pipeline_id", pipelineId)
            .eq("source_metadata->clonado_de->>lead_id", lead.id)
            .limit(1)
            .maybeSingle();
          if (continuationErr) {
            return { type: "create_or_move_lead", status: "failed", error: continuationErr.message };
          }
          if (continuation) {


            publishInContext(ctx, continuation as Record<string, unknown>, contactId);
            return {
              type: "create_or_move_lead",
              status: "success",
              detail: { ja_existia: String((continuation as { id?: unknown }).id ?? ""), origem: lead.id },
            };
          }



          const { clone: createdLocal, anexos: attachments } = await criarCloneNoFunil(ctx.admin, handlerCtx, lead, destination.etapa, {
            ajustes: { retomado_de_lead_id: null },
          });

          publishInContext(ctx, createdLocal, contactId);
          return {
            type: "create_or_move_lead",
            status: "success",
            detail: {
              criado: String(createdLocal.id ?? ""),
              origem: lead.id,
              anexos: attachments.copiados,
              ...(attachments.falhas > 0 ? { anexos_com_falha: attachments.falhas } : {}),
            },
          };
        }
        return { type: "create_or_move_lead", status: "failed", error: "cross_pipeline_move_not_allowed" };
      }



      if (ctx.event?.event_type === "lead.won") {
        return {
          type: "create_or_move_lead",
          status: "failed",
          error: "continuacao_exige_outro_funil",
        };
      }
      const moved = await moveLeadHandler(ctx.admin, handlerCtx, lead.id, {
        to_stage_id: stageId,
        ...(reasonOfLoss ? { lost_reason: reasonOfLoss } : {}),
      });
      publishInContext(ctx, moved, contactId);
      return { type: "create_or_move_lead", status: "success", detail: { moved: lead.id } };
    }
    if (contact) {


      const existing = await negocioAbertoDoContato(ctx.admin, ctx.organizationId, contact.id, pipelineId);
      if (existing) {
        const moved = await moveLeadHandler(ctx.admin, handlerCtx, existing.id, {
          to_stage_id: stageId,
          ...(reasonOfLoss ? { lost_reason: reasonOfLoss } : {}),
        });
        publishInContext(ctx, moved, contact.id);
        return { type: "create_or_move_lead", status: "success", detail: { moved: existing.id } };
      }



      const atOtherPipeline = await openDealInAnotherPipeline(ctx, contact.id, pipelineId);
      if (atOtherPipeline) {
        const transfer = await transfereParaOFunil(ctx.admin, ctx.organizationId, handlerCtx, atOtherPipeline, pipelineId, stageId, REASON_OF_AUTOMATION);
        if (!transfer.ok) {
          return { type: "create_or_move_lead", status: "failed", error: transfer.error };
        }

        publishInContext(ctx, transfer.clone, contact.id);
        return {
          type: "create_or_move_lead",
          status: "success",
          detail: { transferido: String(transfer.clone.id ?? ""), origem: atOtherPipeline.id },
        };
      }
      const created = await createLeadHandler(ctx.admin, handlerCtx, {
        pipeline_id: pipelineId,
        stage_id: stageId,


        title: nomeDoContato(contact) ?? contact.phone_number ?? "Lead from the automation",
        contact_id: contact.id,
        source: "automation",
      } as Parameters<typeof createLeadHandler>[2]);
      publishInContext(ctx, created, contact.id);
      return { type: "create_or_move_lead", status: "success", detail: { created: String(created.id) } };
    }
    return { type: "create_or_move_lead", status: "skipped", detail: { reason: "no_lead_or_contact" } };
  } catch (err) {
    return {
      type: "create_or_move_lead",
      status: "failed",
      error: codeOfRefusal(err),
    };
  }
}


function codeOfRefusal(err: unknown): string {
  if (err instanceof ApiError) return err.code;
  return errorMessage(err);
}


async function openDealInAnotherPipeline(
  ctx: ActionCtx,
  contactId: string,
  pipelineId: string,
): Promise<OrigemParaClonar | null> {
  const { data } = await ctx.admin
    .from("crm_leads")
    .select(COLUNAS_DA_ORIGEM)
    .eq("organization_id", ctx.organizationId)
    .eq("contact_id", contactId)
    .eq("status", "open")
    .neq("pipeline_id", pipelineId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as OrigemParaClonar | null) ?? null;
}




function publishInContext(ctx: ActionCtx, row: Record<string, unknown>, contactId?: string): void {


  const previous = (ctx.context.lead ?? {}) as Record<string, unknown>;
  ctx.context.lead = {
    ...previous,
    ...row,
    contact_id: row.contact_id ?? contactId ?? previous.contact_id ?? null,
  };
}

registerAction({ type: "create_or_move_lead", execute });
