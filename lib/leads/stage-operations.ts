
import type { SupabaseClient } from "@supabase/supabase-js";

import { ApiError } from "@/lib/api/types";
import type { Actor } from "@/lib/api/handlers/types";
import { audit } from "@/lib/audit";
import { buildLeadActivityRow, stageChangeReason } from "@/lib/leads/activity-emitter";
import { recordActivityFailure } from "@/lib/leads/activity-write-failure";
import {
  posicaoEntre,
  slugFromName,
  markerUpdates,
  validateArchiving,
  validateCooldownWindow,
  validateMarker,
  validateStageName,
  type EditableStage,
  type MarkerPatch,
  type MarkerUpdate,
} from "@/lib/leads/stage-editing";
import { changeAuthorship } from "@/lib/operations/authorship";

type SB = SupabaseClient;

export interface StageDeps {
  supabase: SB;
  organizationId: string;
  /** Quem está agindo. NUNCA sai do input — é resolvido de fonte confiável pelo chamador. */
  actor: Actor;
  requestId: string;
}


const COLUMNS =
  "id, name, slug, description, position, is_won, is_lost, is_archived, win_probability, agent_stage_hint, notify_in_inbox, expected_duration_hours, last_change_actor_kind, last_change_at";


export interface VisibleStage {
  id: string;
  name: string;
  slug: string;
  position: number;
  is_won: boolean;
  is_lost: boolean;

  win_probability: number | null;

  avisar_na_central: boolean;

  expected_duration_hours: number | null;

  description: string | null;

  agent_stage_hint: string | null;

  last_change_actor_kind: string | null;
  last_change_at: string | null;
}

type ReadStage = EditableStage & {
  notify_in_inbox?: boolean | null;
  description?: string | null;
  agent_stage_hint?: string | null;
  last_change_actor_kind: string | null;
  last_change_at: string | null;
};


export async function readPipeline(
  supabase: SB,
  orgId: string,
  pipelineId: string,
): Promise<ReadStage[] | null> {
  const { data: pipeline, error: pipeErr } = await supabase
    .from("crm_pipelines")
    .select("id")
    .eq("id", pipelineId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (pipeErr) throw new Error(pipeErr.message);
  if (!pipeline) return null;

  const { data, error } = await supabase
    .from("crm_stages")
    .select(COLUMNS)
    .eq("organization_id", orgId)
    .eq("pipeline_id", pipelineId)
    .order("position", { ascending: true });
  if (error) throw new Error(error.message);

  return (data ?? []) as unknown as ReadStage[];
}


export function body(stages: ReadStage[]): { etapas: VisibleStage[] } {
  return {
    etapas: stages
      .filter((e) => !e.is_archived)
      .map((e) => ({
        id: e.id,
        name: e.name,
        slug: e.slug,
        position: e.position,
        is_won: e.is_won,
        is_lost: e.is_lost,
        win_probability: e.win_probability ?? null,
        avisar_na_central: e.notify_in_inbox === true,
        expected_duration_hours: e.expected_duration_hours ?? null,
        description: e.description ?? null,
        agent_stage_hint: e.agent_stage_hint ?? null,
        last_change_actor_kind: e.last_change_actor_kind ?? null,
        last_change_at: e.last_change_at ?? null,
      })),
  };
}


export function databaseConflict(
  error: { code?: string } | null | undefined,
  nameOfStage: string,
  requestId: string,
): ApiError | null {
  const reason: Record<string, string> = {
    "23505": `Another stage in this pipeline already takes that spot — «${nameOfStage}» couldn't be saved.`,
    "23514": `«${nameOfStage}» changed role in this pipeline (won or lost) while you were editing.`,
  };
  const text = reason[error?.code ?? ""];
  if (!text) return null;
  return new ApiError(
    409,
    "state_conflict",
    undefined,
    requestId,
    `${text} Reload the page and try again.`,
  );
}


function errorOfDatabase(
  error: { code?: string; message: string },
  nameOfStage: string,
  requestId: string,
): ApiError {
  return (
    databaseConflict(error, nameOfStage, requestId) ??
    new ApiError(500, "internal_error", undefined, requestId, error.message)
  );
}


async function pipelineOrNothingDone(deps: StageDeps, pipelineId: string): Promise<ReadStage[]> {
  let stages: ReadStage[] | null;
  try {
    stages = await readPipeline(deps.supabase, deps.organizationId, pipelineId);
  } catch (err) {
    throw new ApiError(500, "internal_error", undefined, deps.requestId, (err as Error).message);
  }


  if (!stages) {
    throw new ApiError(404, "not_found", undefined, deps.requestId, "Pipeline not found.");
  }
  return stages;
}


async function pipelineAfter(
  deps: StageDeps,
  pipelineId: string,
): Promise<{ etapas: VisibleStage[] }> {
  const after = await pipelineOrNothingDone(deps, pipelineId);
  return body(after);
}


function authorOfAudit(actor: Actor): { actorUserId: string | null; metadata: Record<string, unknown> } {
  if (actor.type === "user") return { actorUserId: actor.id, metadata: { actor_type: "user" } };
  return { actorUserId: null, metadata: { actor_type: actor.type, actor_id: actor.id } };
}


export interface CreatedStage {
  stageId: string;
  funil: { etapas: VisibleStage[] };
}


export async function createStage(
  deps: StageDeps,
  input: { pipelineId: string; nome: string; expected_duration_hours?: number | null },
): Promise<CreatedStage> {
  const name = input.nome.trim();
  const stages = await pipelineOrNothingDone(deps, input.pipelineId);



  const verdict = validateStageName(name, stages, null);
  if (!verdict.ok) {
    throw new ApiError(422, "unprocessable_entity", undefined, deps.requestId, verdict.erro);
  }



  if (input.expected_duration_hours !== undefined && input.expected_duration_hours !== null) {
    const window = validateCooldownWindow(input.expected_duration_hours);
    if (!window.ok) {
      throw new ApiError(422, "unprocessable_entity", undefined, deps.requestId, window.erro);
    }
  }

  const authorship = changeAuthorship(deps.actor);
  const row = {
    organization_id: deps.organizationId,
    pipeline_id: input.pipelineId,
    name,


    slug: slugFromName(name, stages.map((e) => e.slug)),
    position: posicaoEntre(stages[stages.length - 1]?.position ?? null, null),
    ...authorship,


    ...(input.expected_duration_hours !== undefined
      ? { expected_duration_hours: input.expected_duration_hours }
      : {}),
  };

  const { data: created, error } = await deps.supabase
    .from("crm_stages")
    .insert(row)
    .select("id")
    .single();
  if (error) throw errorOfDatabase(error as { code?: string; message: string }, name, deps.requestId);

  const author = authorOfAudit(deps.actor);
  const stageId = (created as { id: string }).id;
  void audit({
    action: "pipeline.stage_created",
    actorUserId: author.actorUserId,
    organizationId: deps.organizationId,
    resourceType: "crm_stage",
    resourceId: stageId,
    requestId: deps.requestId,
    metadata: { ...author.metadata, pipeline_id: input.pipelineId, name, slug: row.slug },
  });

  return { stageId, funil: await pipelineAfter(deps, input.pipelineId) };
}


export interface EditRequest {
  name?: string;
  is_won?: boolean;
  is_lost?: boolean;

  win_probability?: number | null;

  depois_de?: string | null;

  avisar_na_central?: boolean;

  expected_duration_hours?: number | null;
}

export async function updateStage(
  deps: StageDeps,
  input: { pipelineId: string; stageId: string; pedido: EditRequest },
): Promise<{ funil: { etapas: VisibleStage[] }; updates: MarkerUpdate[] }> {
  const { pipelineId, stageId, pedido: request } = input;
  const stages = await pipelineOrNothingDone(deps, pipelineId);



  const target = stages.find((e) => e.id === stageId);
  if (!target) {
    throw new ApiError(404, "not_found", undefined, deps.requestId, "Stage not found.");
  }



  if (target.is_archived) {
    throw new ApiError(
      409,
      "state_conflict",
      undefined,
      deps.requestId,
      `The stage «${target.name}» was archived and is no longer on the board. Reload the page.`,
    );
  }


  if (request.name !== undefined) {
    const verdict = validateStageName(request.name, stages, stageId);
    if (!verdict.ok) {
      throw new ApiError(422, "unprocessable_entity", undefined, deps.requestId, verdict.erro);
    }
  }

  if (request.win_probability !== undefined && request.win_probability !== null) {
    const p = request.win_probability;
    if (!Number.isInteger(p) || p < 0 || p > 100) {
      throw new ApiError(
        422,
        "unprocessable_entity",
        undefined,
        deps.requestId,
        "A stage's win probability goes from 0 to 100.",
      );
    }
  }



  if (request.expected_duration_hours !== undefined && request.expected_duration_hours !== null) {
    const verdict = validateCooldownWindow(request.expected_duration_hours);
    if (!verdict.ok) {
      throw new ApiError(422, "unprocessable_entity", undefined, deps.requestId, verdict.erro);
    }
  }

  const hasMarking = request.is_won !== undefined || request.is_lost !== undefined;
  if (hasMarking) {
    const verdict = validateMarker(stages, stageId, request);
    if (!verdict.ok) {
      throw new ApiError(422, "unprocessable_entity", undefined, deps.requestId, verdict.erro);
    }
  }

  const patchOfTarget: MarkerPatch & {
    name?: string;
    position?: number;
    win_probability?: number | null;
    avisar_na_central?: boolean;
    expected_duration_hours?: number | null;
  } = {};
  if (request.name !== undefined) patchOfTarget.name = request.name.trim();

  if (request.win_probability !== undefined) patchOfTarget.win_probability = request.win_probability;
  if (request.avisar_na_central !== undefined) patchOfTarget.avisar_na_central = request.avisar_na_central;

  if (request.expected_duration_hours !== undefined) {
    patchOfTarget.expected_duration_hours = request.expected_duration_hours;
  }

  if (request.depois_de !== undefined) {

    const activeItems = stages.filter((e) => !e.is_archived && e.id !== stageId);
    const i = request.depois_de === null ? -1 : activeItems.findIndex((e) => e.id === request.depois_de);
    if (request.depois_de !== null && i < 0) {
      throw new ApiError(
        422,
        "unprocessable_entity",
        undefined,
        deps.requestId,
        "The stage you chose as a neighbor is no longer in the pipeline. Reload the page.",
      );
    }
    const position = posicaoEntre(activeItems[i]?.position ?? null, activeItems[i + 1]?.position ?? null);


    if (!Number.isFinite(position)) {
      throw new ApiError(
        409,
        "state_conflict",
        undefined,
        deps.requestId,
        "This pipeline's columns are tied in the ordering. Reload the page and move the stage somewhere else.",
      );
    }
    patchOfTarget.position = position;
  }



  const updates: (MarkerUpdate & { patch: typeof patchOfTarget })[] =
    hasMarking ? markerUpdates(stages, stageId, request) : [];
  if (Object.keys(patchOfTarget).length > 0) {
    const i = updates.findIndex((u) => u.stageId === stageId);
    if (i >= 0) updates[i] = { stageId, patch: { ...updates[i]!.patch, ...patchOfTarget } };
    else updates.push({ stageId, patch: patchOfTarget });
  }

  const authorship = changeAuthorship(deps.actor);


  for (const u of updates) {
    const { avisar_na_central: notifyInInbox, ...patch } = u.patch;
    const { error } = await deps.supabase
      .from("crm_stages")
      .update({
        ...patch,
        ...(notifyInInbox !== undefined ? { notify_in_inbox: notifyInInbox } : {}),
        ...authorship,
      })
      .eq("id", u.stageId)
      .eq("organization_id", deps.organizationId)
      .eq("pipeline_id", pipelineId);
    if (!error) continue;

    const name = stages.find((e) => e.id === u.stageId)?.name ?? "escolhida";
    throw errorOfDatabase(error as { code?: string; message: string }, name, deps.requestId);
  }

  if (updates.length > 0) {
    const author = authorOfAudit(deps.actor);
    void audit({
      action: "pipeline.stage_updated",
      actorUserId: author.actorUserId,
      organizationId: deps.organizationId,
      resourceType: "crm_stage",
      resourceId: stageId,
      requestId: deps.requestId,
      metadata: { ...author.metadata, pipeline_id: pipelineId, pedido: request, updates },
    });
  }

  return { funil: await pipelineAfter(deps, pipelineId), updates };
}


export interface ArchivedStage {
  funil: { etapas: VisibleStage[] };

  negociosMovidos: number;
}


export async function archiveStage(
  deps: StageDeps,
  input: { pipelineId: string; stageId: string; destinoId: string | null },
): Promise<ArchivedStage> {
  const { pipelineId, stageId, destinoId: destinationId } = input;
  const stages = await pipelineOrNothingDone(deps, pipelineId);
  const target = stages.find((e) => e.id === stageId);
  if (!target) {
    throw new ApiError(404, "not_found", undefined, deps.requestId, "Stage not found.");
  }


  const {
    data: dealsOfStage,
    count,
    error: contErr,
  } = await deps.supabase
    .from("crm_leads")
    .select("id, contact_id", { count: "exact" })
    .eq("organization_id", deps.organizationId)
    .eq("stage_id", stageId);
  if (contErr) {
    throw new ApiError(500, "internal_error", undefined, deps.requestId, contErr.message);
  }
  const deals = count ?? 0;

  const verdict = validateArchiving(stages, stageId, { negocios: deals, destinoId: destinationId });


  if (!verdict.ok) {
    throw new ApiError(
      422,
      "unprocessable_entity",


      { negocios: deals, precisa_destino: verdict.precisaDestino === true },
      deps.requestId,
      verdict.erro,
    );
  }



  if (deals > 0 && destinationId) {
    const { error } = await deps.supabase
      .from("crm_leads")
      .update({ stage_id: destinationId })
      .eq("organization_id", deps.organizationId)
      .eq("stage_id", stageId);
    if (error) {


      throw new ApiError(
        500,
        "internal_error",
        { erro: error.message },
        deps.requestId,
        `Couldn't move the deals from «${target.name}». The stage is still on the board — try again.`,
      );
    }
  }

  const authorship = changeAuthorship(deps.actor);
  const { error } = await deps.supabase
    .from("crm_stages")
    .update({ is_archived: true, ...authorship })
    .eq("id", stageId)
    .eq("organization_id", deps.organizationId)
    .eq("pipeline_id", pipelineId);
  if (error) {
    throw errorOfDatabase(error as { code?: string; message: string }, target.name, deps.requestId);
  }


  const moved = destinationId ? (dealsOfStage ?? []) : [];
  if (moved.length > 0) {
    const destinationName = stages.find((e) => e.id === destinationId)?.name ?? null;
    const { error: activityError } = await deps.supabase.from("crm_lead_activities").insert(
      (moved as Array<Record<string, unknown>>).map((lead) =>
        buildLeadActivityRow({
          organizationId: deps.organizationId,
          leadId: lead.id as string,
          contactId: (lead.contact_id as string | null) ?? null,
          type: "stage_changed",
          sourceModule: "crm",
          sourceId: stageId,
          actor: deps.actor,
          reason: `${stageChangeReason(target.name, destinationName)} (the stage «${target.name}» was archived)`,
          payload: {
            from_stage_id: stageId,
            to_stage_id: destinationId,
            pipeline_id: pipelineId,
            stage_archived: true,
          },
        }),
      ),
    );


    if (activityError) {
      await recordActivityFailure(deps.supabase, {
        organizationId: deps.organizationId,
        leadId: (moved[0] as Record<string, unknown>).id as string,
        tipo: "stage_changed",
        origem: `pipelines/${pipelineId}/stages/${stageId} archive (${moved.length} deals)`,
        erro: activityError.message,
        requestId: deps.requestId,
      });
    }
  }

  const author = authorOfAudit(deps.actor);
  void audit({
    action: "pipeline.stage_archived",
    actorUserId: author.actorUserId,
    organizationId: deps.organizationId,
    resourceType: "crm_stage",
    resourceId: stageId,
    requestId: deps.requestId,
    metadata: {
      ...author.metadata,
      pipeline_id: pipelineId,
      name: target.name,
      destino_id: destinationId,
      negocios_movidos: destinationId ? deals : 0,
    },
  });

  return {
    funil: await pipelineAfter(deps, pipelineId),
    negociosMovidos: destinationId ? deals : 0,
  };
}
