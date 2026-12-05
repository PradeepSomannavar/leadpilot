import type { SupabaseClient } from "@supabase/supabase-js";

import type { HandlerCtx } from "@/lib/api/handlers/types";
import { ApiError } from "@/lib/api/types";
import {
  fieldsWithAttachment,
  requiredFieldsRejection,
  pipelineSettings,
  validateRequiredFields,
} from "@/lib/leads/campos-exigidos";
import {
  chooseDestinationStage,
  rejectPipelineChange,
  type PipelineStage,
  type CloneSource,
} from "@/lib/leads/clonar-para-funil";
import { createPipelineClone } from "@/lib/leads/clone-com-anexos";
import { closeRequest } from "@/lib/leads/encerramento";
import { sourceLossReason } from "@/lib/leads/motivo-da-perda";


export const SOURCE_COLUMNS =
  "id, pipeline_id, status, title, description, contact_id, value_cents, currency, " +
  "owner_user_id, owner_agent_id, expected_close_date, tags, source, custom_fields, source_metadata";


export type TransferSource = CloneSource;


export async function transferToPipeline(
  admin: SupabaseClient,
  organizationId: string,
  handlerCtx: HandlerCtx,
  source: CloneSource,
  pipelineId: string,
  stageId: string | null,
  reasonInTimeline: string,
): Promise<
  | { ok: true; clone: Record<string, unknown>; anexos: { copiados: number; falhas: number } }
  | { ok: false; error: string }
> {
  const rejection = rejectPipelineChange(source, pipelineId);
  if (rejection) return { ok: false, error: rejection.code };

  const { data: stages, error: stagesErr } = await admin
    .from("crm_stages")
    .select("id, pipeline_id, position, is_won, is_lost, is_archived")
    .eq("organization_id", organizationId)
    .eq("pipeline_id", pipelineId)
    .eq("is_archived", false)
    .order("position", { ascending: true });
  if (stagesErr) return { ok: false, error: stagesErr.message };

  const destination = chooseDestinationStage((stages ?? []) as PipelineStage[], stageId);
  if (!destination.ok) return { ok: false, error: destination.code };

  const { data: stageOfLoss, error: lossErr } = await admin
    .from("crm_stages")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("pipeline_id", source.pipeline_id)
    .eq("is_lost", true)
    .eq("is_archived", false)
    .limit(1)
    .maybeSingle();
  if (lossErr) return { ok: false, error: lossErr.message };
  if (!stageOfLoss) return { ok: false, error: "origem_sem_etapa_de_perda" };



  const settingsOfSource = await pipelineSettings(admin, source.pipeline_id);
  const verdictOfSource = validateRequiredFields({
    lead: source as unknown as Record<string, unknown>,
    settingsDoFunil: settingsOfSource,
    camposComAnexo: await fieldsWithAttachment(admin, settingsOfSource, organizationId, source.id),
    destino: { stageId: stageOfLoss.id, desfecho: "lost" },
    motivoDeGanho: null,
  });
  if (verdictOfSource.faltando.length > 0) {
    const rejectionOfSource = requiredFieldsRejection(
      verdictOfSource.faltando,
      handlerCtx.idioma,
    );
    throw new ApiError(
      422,
      rejectionOfSource.codigo,
      { faltando: verdictOfSource.faltando },
      handlerCtx.requestId,
      rejectionOfSource.mensagem,
    );
  }



  const { clone, anexos: attachments } = await createPipelineClone(admin, handlerCtx, source, destination.etapa);

  await closeRequest(admin, handlerCtx, {
    leadId: source.id,
    desfecho: "lost",
    motivo: sourceLossReason(null),
    razaoNaTimeline: reasonInTimeline,
    payloadNaTimeline: { to_pipeline_id: pipelineId, to_lead_id: clone.id },
  });

  return { ok: true, clone: clone as unknown as Record<string, unknown>, anexos: attachments };
}
