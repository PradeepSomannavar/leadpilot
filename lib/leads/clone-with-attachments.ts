
import type { SupabaseClient } from "@supabase/supabase-js";

import { createLeadHandler } from "@/app/api/v1/leads/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";

import { copyCloneAttachments, copiarObjetoPeloAdmin, type CopyStorageObject } from "./clone-attachments";
import { buildClonePayload, type PipelineStage, type CloneSource } from "./clonar-for-pipeline";

export interface CloneWithAttachments {
  clone: Record<string, unknown>;
  anexos: { copiados: number; falhas: number };
}

export interface CloneOptions {

  ajustes?: Record<string, unknown>;

  copiarObjeto?: CopyStorageObject;
}

export async function createPipelineClone(
  db: SupabaseClient,
  ctx: HandlerCtx,
  source: CloneSource,
  stage: PipelineStage,
  options: CloneOptions = {},
): Promise<CloneWithAttachments> {
  const payload = { ...buildClonePayload(source, stage), ...(options.ajustes ?? {}) };
  const clone = await createLeadHandler(db, ctx, payload);
  const attachments = await copyCloneAttachments(
    db,
    {
      organizationId: ctx.organization_id,
      origemLeadId: source.id,
      destinoLeadId: String(clone.id),
    },
    options.copiarObjeto ?? copiarObjetoPeloAdmin(),
  );
  return { clone, anexos: attachments };
}
