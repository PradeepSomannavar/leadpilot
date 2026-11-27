import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET/PUT /api/v1/pipelines/[id]/agent-mapping — tells the agent where the
 * stages of THIS pipeline are.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { LEAD_STAGES, type LeadStage } from "@/lib/agent-engine/agent/lead-state";
import { diffParaUpdates, validarMapeamento, type EtapaDoMapa } from "@/lib/leads/agent-mapping";
import { anexaFluxos, carregaFluxosPorEtapa, type FluxosPorEtapa } from "@/lib/followup/fluxos-da-etapa";
import { createClient } from "@/lib/supabase/server";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

/**
 * `.min(1)`, not `.uuid()`: an id that is not a UUID is still a "stage that
 * does not belong to this pipeline", and the pure rule responds in Portuguese with the stage name.
 */
const escolha = z.string().min(1).nullable();

/**
 * `satisfies` is the compile-time guard for the total contract: if `LEAD_STAGES`
 * gains a step and this list does not, `tsc` fails here instead of the route accepting an incomplete mapping.
 */
const bodySchema = z.object({
  mapeamento: z
    .object({
      new: escolha,
      contacted: escolha,
      qualifying: escolha,
      qualified: escolha,
      negotiating: escolha,
      won: escolha,
      lost: escolha,
    } satisfies Record<LeadStage, typeof escolha>)
    .strict(),
});

/**
 * Pipeline state as the UI needs it. Returns `null` when the pipeline does not
 * belong to this organization — the caller treats that as 404, the SAME response as a nonexistent pipeline.
 */
/**
 * The stage as THIS route reads it: the mapping settings plus the author of the
 * last configuration change.
 */
type StageWithAuthor = EtapaDoMapa & {
  /** Close probability calibrated by the manager, 0–100; `null` = not calibrated. */
  win_probability?: number | null;
  avisar_na_central?: boolean | null;
  /**
   * Stage "cooling" window, in hours (`crm_stages.expected_duration_hours`).
   * `null` = the stage has no configuration and the radar uses the 24 h/72 h default.
   */
  expected_duration_hours?: number | null;
  last_change_actor_kind: string | null;
  last_change_at: string | null;
};

async function readPipeline(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  pipelineId: string,
): Promise<{ etapas: StageWithAuthor[] } | null> {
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
    // Author information comes from the SAME read already used by the stages UI. A second
    // query just for it would add a round trip per render on a configuration
    // screen — and another way for the list and author information to diverge.
    .select(
      "id, name, is_won, is_lost, win_probability, agent_stage_hint, avisar_na_central, expected_duration_hours, last_change_actor_kind, last_change_at",
    )
    .eq("organization_id", orgId)
    .eq("pipeline_id", pipelineId)
    .eq("is_archived", false)
    .order("position", { ascending: true });
  if (error) throw new Error(error.message);

  return { etapas: (data ?? []) as unknown as StageWithAuthor[] };
}

/** All seven steps are always present: readers do not need to know which are missing. */
function stageMap(stages: EtapaDoMapa[]): Record<LeadStage, string | null> {
  const mapping = Object.fromEntries(LEAD_STAGES.map((p) => [p, null])) as Record<
    LeadStage,
    string | null
  >;
  for (const e of stages) {
    const hint = e.agent_stage_hint;
    if (hint && (LEAD_STAGES as readonly string[]).includes(hint)) {
      mapping[hint as LeadStage] = e.id;
    }
  }
  return mapping;
}

function body(stages: StageWithAuthor[], flows: FluxosPorEtapa | null) {
  // #3603 — `flows` is the read-only list of "which flows trigger on entry
  // to this stage", attached by the SAME function used by the stages GET.
  const stagesWithFlows = anexaFluxos(
    stages.map((e) => ({
      id: e.id,
      name: e.name,
      is_won: e.is_won,
      is_lost: e.is_lost,
      // #2999: the select included the column since bec1ab38c, but the response body
      // dropped it — the stages UI reads it HERE and showed an empty probability after reload.
      win_probability: e.win_probability ?? null,
      avisar_na_central: e.avisar_na_central === true,
      // The cooling window is returned in the SAME read: the stages UI edits it,
      // and without it here the field would always start empty — an edit …
      expected_duration_hours: e.expected_duration_hours ?? null,
      last_change_actor_kind: e.last_change_actor_kind ?? null,
      last_change_at: e.last_change_at ?? null,
    })),
    flows,
  );

  return {
    // `anexaFluxos` only creates the field when the flow read succeeded:
    // missing means "not loaded"; an empty list means "there are none".
    etapas: stagesWithFlows,
    mapeamento: stageMap(stages),
  };
}

export async function GET(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "pipeline_agent_mapping" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);

  const { id: pipelineId } = await ctx.params;
  const supabase = await createClient();

  try {
    const pipeline = await readPipeline(supabase, authz.org.orgId, pipelineId);
    if (!pipeline) return fail("not_found", t("Pipeline not found."), 404, { requestId });
    // #3603 — one query for the entire pipeline (not one per stage). A failure
    // here does NOT fail the mapping read:
    let flows: FluxosPorEtapa | null = null;
    try {
      flows = await carregaFluxosPorEtapa(supabase, authz.org.orgId);
    } catch {
      flows = null;
    }
    return ok(body(pipeline.etapas, flows), { requestId });
  } catch (err) {
    return fail("internal_error", (err as Error).message, 500, { requestId });
  }
}

export async function PUT(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "pipeline_agent_mapping" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const orgId = authz.org.orgId;

  const { id: pipelineId } = await ctx.params;

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return fail("invalid_request", t("Body is not valid JSON."), 400, { requestId });
  }

  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return fail(
      "validation_failed",
      t("Send the full mapping of the seven support steps."),
      422,
      { requestId, details: parsed.error.flatten() },
    );
  }

  const supabase = await createClient();

  let pipeline: Awaited<ReturnType<typeof readPipeline>>;
  try {
    pipeline = await readPipeline(supabase, orgId, pipelineId);
  } catch (err) {
    return fail("internal_error", (err as Error).message, 500, { requestId });
  }
  // A pipeline from another organization is rejected HERE, before any writes:
  // returning 404 after saving would be worse than returning 200.
  if (!pipeline) return fail("not_found", t("Pipeline not found."), 404, { requestId });

  const { mapeamento: mapping } = parsed.data;

  // ⚠️ VALIDATE BEFORE TOUCHING THE DATABASE. The 0084 CHECK is the safety net, not
  // the first line of defense:
  const validation = validarMapeamento(mapping, pipeline.etapas);
  if (!validation.ok) {
    return fail("unprocessable_entity", validation.erros[0]!, 422, {
      requestId,
      details: { erros: validation.erros },
    });
  }

  const updates = diffParaUpdates(pipeline.etapas, mapping);

  // ⚠️ SEQUENTIALLY, IN DIFF ORDER. The unique index `uniq_crm_stages_pipeline_hint`
  // is immediate:
  for (const u of updates) {
    const { error } = await supabase
      .from("crm_stages")
      .update({ agent_stage_hint: u.hint })
      .eq("id", u.stageId)
      .eq("organization_id", orgId)
      .eq("pipeline_id", pipelineId);
    if (!error) continue;

    // Both database rejections mean the same thing to the user: the pipeline
    // changed between the read and the write.
    const stageName = pipeline.etapas.find((e) => e.id === u.stageId)?.name ?? "escolhida";
    const conflicts: Record<string, string> = {
      "23505": `The «${stageName}» stage already represents that step of the conversation.`,
      "23514": `The «${stageName}» stage changed role in this pipeline (won or lost) while you were editing.`,
    };
    const reason = conflicts[(error as { code?: string }).code ?? ""];
    if (reason) {
      return fail("state_conflict", `${reason} Reload the page and try again.`, 409, {
        requestId,
      });
    }
    return fail("internal_error", error.message, 500, { requestId });
  }

  if (updates.length > 0) {
    void audit({
      action: "pipeline.agent_mapping_updated",
      actorUserId: authz.user.id,
      organizationId: orgId,
      resourceType: "crm_pipeline",
      resourceId: pipelineId,
      requestId,
      metadata: { mapeamento: mapping, updates },
    });
  }

  // Read back instead of echoing the request: the UI shows what is in the database,
  // even if a partial update left the pipeline different from the submitted mapping.
  try {
    const updatedPipeline = await readPipeline(supabase, orgId, pipelineId);
    if (!updatedPipeline) return fail("not_found", t("Pipeline not found."), 404, { requestId });
    // #3603 — the PUT response REPLACES the UI cache, so it carries the
    // flow list just like the GET:
    let flows: FluxosPorEtapa | null = null;
    try {
      flows = await carregaFluxosPorEtapa(supabase, orgId);
    } catch {
      flows = null;
    }
    return ok(body(updatedPipeline.etapas, flows), { requestId });
  } catch (err) {
    return fail("internal_error", (err as Error).message, 500, { requestId });
  }
}
