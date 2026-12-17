import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/leads/[id]/clone — move a deal to ANOTHER pipeline. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { createPipelineClone } from "@/lib/leads/clone-with-attachments";
import { hideMetaProofInResponse } from "@/lib/leads/evidence-meta-lead-submitted";
import { modoDeReabertura } from "@/lib/leads/reabertura";
import {
  requiredFieldsRejection,
  pipelineSettings,
  validateRequiredFields,
} from "@/lib/leads/fields-exigidos";
import { listPipelinesHandler } from "@/app/api/v1/pipelines/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { ApiError } from "@/lib/api/types";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { translate } from "@/lib/i18n/dicionario";
import {
  DESTINATION_PIPELINE_NOT_FOUND,
  SOURCE_WITHOUT_LOST_STAGE,
  chooseDestinationStage,
  buildClonePayload,
  rejectPipelineChange,
  destinationRecord,
  type PipelineStage,
  type CloneSource,
} from "@/lib/leads/clonar-for-pipeline";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { recordActivityFailure } from "@/lib/leads/activity-write-failure";
import { closeRequest } from "@/lib/leads/closing";
import {
  sourceLossReason,
  recusaDeMotivoForaDoVocabulario,
} from "@/lib/leads/loss-reason";
import { cloneLeadSchema, validateRequest } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase/admin";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
  * The destination screen needs the stage: `id`/`name` for the selector and the
  * three fields that say whether it can RECEIVE the deal.
 */
interface DestinationStage {
  id: string;
  pipeline_id: string;
  name: string;
    /** Postgres `numeric` arrives as a string through PostgREST. */
  position: number | string;
  is_won: boolean;
  is_lost: boolean;
}

/** What the screen receives: no `pipeline_id`, which is already the pipeline key in the response. */
type ResponseStage = Omit<DestinationStage, "pipeline_id">;

/** GET /api/v1/leads/[id]/clone — WHERE this deal can go. */
export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const { id: leadId } = await ctx.params;

  const supabase = await createClient();
  const authz = await requireRole("agent", { requestId, resource: "crm_leads" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  const { data: origem, error: selErr } = await supabase
    .from("crm_leads")
    .select("id, pipeline_id")
    .eq("id", leadId)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  if (selErr) return fail("internal_error", selErr.message, 500, { requestId });
  if (!origem) return fail("not_found", t("Lead not found."), 404, { requestId });

  const { pipelines } = await listPipelinesHandler(supabase, {
    organization_id: authz.org.orgId,
    actor: { type: "user", id: authz.user.id },
    requestId,
  });

  const destinationIds = pipelines
    .filter((p) => p.id !== (origem as { pipeline_id: string }).pipeline_id)
    .map((p) => p.id);

    // A single pipeline (new installation) isn't an error: the screen explains there's no destination.
    // Without this guard `.in("pipeline_id", [])` would ask the database for nothing.
  const { data: stages, error: stagesErr } =
    destinationIds.length === 0
      ? { data: [] as DestinationStage[], error: null }
      : await supabase
          .from("crm_stages")
          .select("id, pipeline_id, name, position, is_won, is_lost")
          .eq("organization_id", authz.org.orgId)
          .in("pipeline_id", destinationIds)
          .eq("is_archived", false)
          .order("position", { ascending: true });

  if (stagesErr) return fail("internal_error", stagesErr.message, 500, { requestId });

  const stagesByPipeline = new Map<string, ResponseStage[]>();
  for (const stage of (stages ?? []) as DestinationStage[]) {
    const list = stagesByPipeline.get(stage.pipeline_id) ?? [];
    list.push({
      id: stage.id,
      name: stage.name,
      position: stage.position,
      is_won: stage.is_won,
      is_lost: stage.is_lost,
    });
    stagesByPipeline.set(stage.pipeline_id, list);
  }

  const destinos = pipelines
    .filter((p) => p.id !== (origem as { pipeline_id: string }).pipeline_id)
    .map((p) => ({ id: p.id, name: p.name, stages: stagesByPipeline.get(p.id) ?? [] }));

  return ok({ pipelines: destinos }, { requestId });
}

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id: leadId } = await ctx.params;

  const supabase = await createClient();
  // spec 13 §4: writes require agent+ (viewer is read-only).
  const authz = await requireRole("agent", { requestId, resource: "crm_leads" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  const handlerCtx: HandlerCtx = {
    organization_id: authz.org.orgId,
    actor: { type: "user", id: authz.user.id },
    requestId,
    idioma: authz.user.idioma,
  };

  try {
    const input = await validateRequest(cloneLeadSchema, req);

        // Explicit organization filter as defense in depth:
    const { data: origem, error: selErr } = await supabase
      .from("crm_leads")
      .select("*")
      .eq("id", leadId)
      .eq("organization_id", handlerCtx.organization_id)
      .maybeSingle();

    if (selErr) {
      return fail("internal_error", selErr.message, 500, { requestId });
    }
    if (!origem) {
      return fail("not_found", t("Lead not found."), 404, { requestId });
    }

    const { data: destinationPipeline, error: pipelineError } = await supabase
      .from("crm_pipelines")
      .select("id, name")
      .eq("id", input.pipeline_id)
      .eq("organization_id", handlerCtx.organization_id)
      .maybeSingle();

    if (pipelineError) {
      return fail("internal_error", pipelineError.message, 500, { requestId });
    }
    if (!destinationPipeline) {
      return fail("pipeline_not_found", t(DESTINATION_PIPELINE_NOT_FOUND), 404, { requestId });
    }

        // The SOURCE pipeline answers TWO things before the first write:
    const { data: sourcePipeline, error: sourcePipelineError } = await supabase
      .from("crm_pipelines")
      .select("settings, name")
      .eq("id", (origem as CloneSource).pipeline_id)
      .eq("organization_id", handlerCtx.organization_id)
      .maybeSingle();

    if (sourcePipelineError) {
      return fail("internal_error", sourcePipelineError.message, 500, { requestId });
    }
    const sourceMode = modoDeReabertura(
      (sourcePipeline as { settings?: unknown } | null)?.settings,
    );

    const recusa = rejectPipelineChange(
      origem as CloneSource,
      input.pipeline_id,
      sourceMode,
    );
    if (recusa) {
      return fail(recusa.code, t(recusa.texto), recusa.status, { requestId });
    }

        // `lost_reason` arrives from the caller as a free-form string (cloneLeadSchema only requires
        // non-empty), and `fn_validate_lost_reason_required` refuses it — …
    const rejectedReason = recusaDeMotivoForaDoVocabulario({
      motivo: input.lost_reason,
      settingsDoFunil: (sourcePipeline as { settings?: unknown } | null)?.settings ?? null,
      idioma: authz.user.idioma,
    });
    if (rejectedReason) {
      return fail(rejectedReason.codigo, rejectedReason.mensagem, 422, { requestId });
    }

    const { data: stages, error: stagesErr } = await supabase
      .from("crm_stages")
      .select("id, pipeline_id, position, is_won, is_lost, is_archived")
      .eq("organization_id", handlerCtx.organization_id)
      .eq("pipeline_id", input.pipeline_id)
      .eq("is_archived", false)
      .order("position", { ascending: true });

    if (stagesErr) {
      return fail("internal_error", stagesErr.message, 500, { requestId });
    }

    const destino = chooseDestinationStage(
      (stages ?? []) as PipelineStage[],
      input.stage_id ?? null,
    );
    if (!destino.ok) {
      return fail(destino.code, t(destino.texto), destino.status, { requestId });
    }

        // The clone is born in a stage of the destination pipeline, and entering it is the same
        // trigger as dragging and resuming:
    const destinationSettings = await pipelineSettings(supabase, destino.etapa.pipeline_id);
    const fieldVerdict = validateRequiredFields({
      lead: { custom_fields: (origem as CloneSource).custom_fields ?? {} },
      settingsDoFunil: destinationSettings,
      destino: { stageId: destino.etapa.id, desfecho: null },
      motivoDeGanho: null,
      semAnexosAinda: true,
    });
    if (fieldVerdict.faltando.length > 0) {
      const fieldRefusal = requiredFieldsRejection(
        fieldVerdict.faltando,
        authz.user.idioma,
      );
      return fail(fieldRefusal.codigo, fieldRefusal.mensagem, 422, {
        details: { faltando: fieldVerdict.faltando },
        requestId,
      });
    }

        // `encerraDemanda` refuses with 422 `pipeline_no_lost_stage` when the SOURCE pipeline
        // has no unarchived lost stage — and it runs AFTER creation …
    const sourceAlreadyClosed = (origem as CloneSource).status !== "open";
    if (!sourceAlreadyClosed) {
      const { data: sourceLossStage, error: lossError } = await supabase
        .from("crm_stages")
        .select("id")
        .eq("organization_id", handlerCtx.organization_id)
        .eq("pipeline_id", (origem as CloneSource).pipeline_id)
        .eq("is_lost", true)
        .eq("is_archived", false)
        .limit(1)
        .maybeSingle();

      if (lossError) {
        return fail("internal_error", lossError.message, 500, { requestId });
      }
      if (!sourceLossStage) {
        return fail(
          "pipeline_no_lost_stage",
          t(SOURCE_WITHOUT_LOST_STAGE),
          422,
          { requestId },
        );
      }
    }

        // The destination card is born WITH the source card's attachments (#4544):
    const servidor = createAdminClient();
    const cloneSourceMetadata = buildClonePayload(origem as CloneSource, destino.etapa).source_metadata;
    const withoutLink = { ...cloneSourceMetadata };
    delete withoutLink.clonado_de;
        // A source that was already moved (a retry of `novo_negocio`) carries
        // its `movido_para`, and the clone inherits it as it always has — through the UPDATE.
    delete withoutLink.movido_para;
    const { clone, anexos: attachments } = await createPipelineClone(
      supabase,
      handlerCtx,
      origem as CloneSource,
      destino.etapa,
      { ajustes: { source_metadata: withoutLink } },
    );

        // Partial failure follows the header rule: the clone already exists (visible and
        // repairable), the source stays OPEN — closing it happens after this — and …
    const { data: linked, error: linkError } = await servidor
      .from("crm_leads")
      .update({ source_metadata: cloneSourceMetadata })
      .eq("id", String(clone.id))
      .eq("organization_id", handlerCtx.organization_id)
      .select("source_metadata")
      .maybeSingle();
    if (linkError || !linked) {
      logger.error("[leads/clone] o clone nasceu, mas o vínculo com a origem não foi gravado", {
        lead_id: leadId,
        cloned_lead_id: clone.id,
        organization_id: handlerCtx.organization_id,
        error: linkError?.message ?? "nenhuma linha atualizada",
        requestId,
      });
      return fail("internal_error", linkError?.message ?? "clone_link_not_written", 500, {
        details: { cloned_lead_id: clone.id },
        requestId,
      });
    }
    clone.source_metadata = (linked as { source_metadata: unknown }).source_metadata;

    const destination = destinationRecord(clone);
    const sourcePipelineName = (sourcePipeline as { name?: string | null } | null)?.name ?? null;
    const destinationPipelineName = (destinationPipeline as { name?: string | null }).name ?? null;

        // `source_metadata` stores the pointers, but no screen reads it — the
        // dossier timeline comes from `crm_lead_activities` (hooks/leads/useLeadTimeline.ts). …
    const cloneActivity = await emitLeadActivity(supabase, {
      organizationId: handlerCtx.organization_id,
      leadId: String(destination.lead_id),
      contactId: (origem as CloneSource).contact_id ?? null,
      type: "moved_from_pipeline",
      sourceModule: "crm",
      sourceId: leadId,
      actor: handlerCtx.actor,
      reason: sourcePipelineName ? `Came from the ${sourcePipelineName} pipeline` : "Came from another pipeline",
      payload: {
        from_pipeline_id: (origem as CloneSource).pipeline_id,
        from_lead_id: leadId,
      },
    });
    if (!cloneActivity.ok) {
            // Fail LOW, as in `encerraDemanda`: the clone already exists, and tying the
            // move to the timeline would make the operation hostage to the record.
      await recordActivityFailure(supabase, {
        organizationId: handlerCtx.organization_id,
        leadId: String(destination.lead_id),
        tipo: "moved_from_pipeline",
        origem: "app/api/v1/leads/[id]/clone",
        erro: cloneActivity.error,
        requestId,
      });
    }

        // Writing `lost` over `won` — or over `lost` with a DIFFERENT reason
        // — would erase the previous outcome, which is exactly half the value of this …
    const motivo = sourceAlreadyClosed
      ? ((origem as { lost_reason?: string | null }).lost_reason ?? null)
      : sourceLossReason(input.lost_reason);
    let sourceClosed: Record<string, unknown> | null = null;
    if (!sourceAlreadyClosed) {
      const closed = await closeRequest(supabase, handlerCtx, {
        leadId,
        desfecho: "lost",
        motivo,
        razaoNaTimeline: destinationPipelineName
          ? `Moved to the ${destinationPipelineName} pipeline`
          : "Moved to another pipeline",
        payloadNaTimeline: {
          to_pipeline_id: input.pipeline_id,
          to_lead_id: destination.lead_id,
        },
      });
      sourceClosed = closed.lead as Record<string, unknown>;
    }

        // Where the source ended up. It stays on the SOURCE because the clone already carries
        // `clonado_de`: each side stores the pointer to the other.
    const sourceMetadata = {
      ...(((origem as CloneSource).source_metadata ?? {}) as Record<string, unknown>),
      movido_para: destination,
    };

    const { data: origemFinal, error: updErr } = await servidor
      .from("crm_leads")
      .update({ source_metadata: sourceMetadata, updated_at: new Date().toISOString() })
      .eq("id", leadId)
      .eq("organization_id", handlerCtx.organization_id)
      .select("*")
      .maybeSingle();

    if (updErr) {
      return fail("internal_error", updErr.message, 500, { requestId });
    }

    await audit({
      action: "lead.moved_to_pipeline",
      actorUserId: authz.user.id,
      organizationId: handlerCtx.organization_id,
      resourceType: "crm_lead",
      resourceId: leadId,
      requestId,
      metadata: {
        actor_type: "user",
        from_pipeline_id: (origem as CloneSource).pipeline_id,
        to_pipeline_id: input.pipeline_id,
        to_stage_id: destino.etapa.id,
        cloned_lead_id: destination.lead_id,
        lost_reason: motivo,
      },
    });

        // 201, not 200: the route CREATES a resource, like `POST /api/v1/leads`
    // (app/api/v1/leads/route.ts).
    return ok(
      {
        lead: clone,
        origem: hideMetaProofInResponse((origemFinal ?? sourceClosed ?? origem) as Record<string, unknown>),
                // How many attachments the new card inherited from the source (#4544). Additive to the
                // contract: existing readers of `lead`/`origem` don't change.
        anexos: attachments.copiados,
      },
      { requestId, status: 201 },
    );
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, {
        details: err.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw err;
  }
}
