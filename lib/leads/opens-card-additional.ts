import type { SupabaseClient } from "@supabase/supabase-js";

import type { HandlerCtx } from "@/lib/api/handlers/types";
import { createLeadHandler } from "@/app/api/v1/leads/_handler";
import {
  chooseDestinationStage,
  type PipelineStage,
  type CloneSource,
} from "@/lib/leads/clonar-for-pipeline";


export async function openAdditionalPipelineCard(
  admin: SupabaseClient,
  organizationId: string,
  handlerCtx: HandlerCtx,
  source: CloneSource,
  pipelineId: string,
  stageId: string | null,
): Promise<{ ok: true; card: Record<string, unknown> } | { ok: false; error: string }> {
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

  const card = await createLeadHandler(admin, handlerCtx, {
    pipeline_id: destination.etapa.pipeline_id,
    stage_id: destination.etapa.id,
    title: source.title,
    contact_id: source.contact_id ?? null,
    source: source.source ?? "manual",

    tags: [],
    source_metadata: {
      aberto_ao_lado_de: { lead_id: source.id, pipeline_id: source.pipeline_id },
    },
  });

  return { ok: true, card: card as unknown as Record<string, unknown> };
}
