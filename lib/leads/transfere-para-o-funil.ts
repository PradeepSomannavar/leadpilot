import type { SupabaseClient } from "@supabase/supabase-js";

import type { HandlerCtx } from "@/lib/api/handlers/types";
import { ApiError } from "@/lib/api/types";
import {
  camposComAnexo,
  recusaDeCamposObrigatorios,
  settingsDoFunil,
  validaCamposExigidos,
} from "@/lib/leads/campos-exigidos";
import {
  escolheEtapaDeDestino,
  recusaTrocaDeFunil,
  type EtapaDoFunil,
  type OrigemParaClonar,
} from "@/lib/leads/clonar-para-funil";
import { criarCloneNoFunil } from "@/lib/leads/clone-com-anexos";
import { encerraDemanda } from "@/lib/leads/encerramento";
import { motivoDaPerdaDaOrigem } from "@/lib/leads/motivo-da-perda";


export const COLUNAS_DA_ORIGEM =
  "id, pipeline_id, status, title, description, contact_id, value_cents, currency, " +
  "owner_user_id, owner_agent_id, expected_close_date, tags, source, custom_fields, source_metadata";


export type OrigemDaTransferencia = OrigemParaClonar;


export async function transfereParaOFunil(
  admin: SupabaseClient,
  organizationId: string,
  handlerCtx: HandlerCtx,
  source: OrigemParaClonar,
  pipelineId: string,
  stageId: string | null,
  reasonInTimeline: string,
): Promise<
  | { ok: true; clone: Record<string, unknown>; anexos: { copiados: number; falhas: number } }
  | { ok: false; error: string }
> {
  const rejection = recusaTrocaDeFunil(source, pipelineId);
  if (rejection) return { ok: false, error: rejection.code };

  const { data: stages, error: stagesErr } = await admin
    .from("crm_stages")
    .select("id, pipeline_id, position, is_won, is_lost, is_archived")
    .eq("organization_id", organizationId)
    .eq("pipeline_id", pipelineId)
    .eq("is_archived", false)
    .order("position", { ascending: true });
  if (stagesErr) return { ok: false, error: stagesErr.message };

  const destination = escolheEtapaDeDestino((stages ?? []) as EtapaDoFunil[], stageId);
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



  const settingsOfSource = await settingsDoFunil(admin, source.pipeline_id);
  const verdictOfSource = validaCamposExigidos({
    lead: source as unknown as Record<string, unknown>,
    settingsDoFunil: settingsOfSource,
    camposComAnexo: await camposComAnexo(admin, settingsOfSource, organizationId, source.id),
    destino: { stageId: stageOfLoss.id, desfecho: "lost" },
    motivoDeGanho: null,
  });
  if (verdictOfSource.faltando.length > 0) {
    const rejectionOfSource = recusaDeCamposObrigatorios(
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



  const { clone, anexos: attachments } = await criarCloneNoFunil(admin, handlerCtx, source, destination.etapa);

  await encerraDemanda(admin, handlerCtx, {
    leadId: source.id,
    desfecho: "lost",
    motivo: motivoDaPerdaDaOrigem(null),
    razaoNaTimeline: reasonInTimeline,
    payloadNaTimeline: { to_pipeline_id: pipelineId, to_lead_id: clone.id },
  });

  return { ok: true, clone: clone as unknown as Record<string, unknown>, anexos: attachments };
}
