import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET /api/v1/pipelines — lists the active organization's pipelines (name + slug), RLS-scoped.
 * Previously, only the internal handler existed (used by MCP);
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import {
  INITIAL_STAGES,
  posicaoEntre,
  pipelineSlug,
  validatePipelineName,
  type EditablePipeline,
} from "@/lib/pipelines/pipeline-editing";
import { createClient } from "@/lib/supabase/server";
import { databaseConflict, body, readPipelines } from "./_pipelines";
import { listPipelinesHandler } from "./_handler";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "pipelines" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  const supabase = await createClient();
  try {
    const { pipelines } = await listPipelinesHandler(supabase, {
      organization_id: authz.org.orgId,
      actor: { type: "user", id: authz.user.id },
      requestId,
    });
    return ok(pipelines, { requestId });
  } catch {
    return fail("internal_error", t("Failed to list pipelines."), 500, { requestId });
  }
}

// `.max(80)`: the name is the title of a list row and the board header, not a
// paragraph. The database has no limit, but the UI breaks well before that.
const bodySchema = z
  .object({
    name: z.string().min(1).max(80),
    description: z.string().max(280).nullable().optional(),
  })
  .strict();

/** The stages created with a pipeline, using the board's position scale. */
function initialStages(orgId: string, pipelineId: string) {
  return INITIAL_STAGES.map((stage, i) => ({
    organization_id: orgId,
    pipeline_id: pipelineId,
    name: stage.name,
    slug: stage.slug,
    position: (i + 1) * 1000,
    is_won: stage.is_won,
    is_lost: stage.is_lost,
  }));
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "crm_pipelines" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const orgId = authz.org.orgId;

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return fail("invalid_request", t("Body is not valid JSON."), 400, { requestId });
  }

  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return fail("unprocessable_entity", t("Give the pipeline a name — it's what appears in the list."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const name = parsed.data.name.trim();
  const description = parsed.data.description?.trim() || null;

  const supabase = await createClient();

  let pipelines: EditablePipeline[];
  try {
    pipelines = await readPipelines(supabase, orgId);
  } catch (err) {
    return fail("internal_error", (err as Error).message, 500, { requestId });
  }

  // ⚠️ VALIDATE BEFORE TOUCHING THE DATABASE. The unique index is the safety net, not
  // the first line of defense: a raw 23505 does not say WHICH pipeline already has this name.
  const validation = validatePipelineName(name, pipelines, null);
  if (!validation.ok) return fail("unprocessable_entity", validation.erro, 422, { requestId });

  const row = {
    organization_id: orgId,
    name,
    description,
    // Archived pipelines count toward the slug: `uniq_crm_pipelines_org_slug` is not partial.
    slug: pipelineSlug(name, pipelines.map((f) => f.slug)),
    // At the end of the list: placing a new pipeline in the middle would make the UI decide
    // on behalf of whoever created it. `lerFunis` returns them in order.
    position: posicaoEntre(pipelines[pipelines.length - 1]?.position ?? null, null),
    // ⚠️ THE ORGANIZATION'S FIRST PIPELINE IS CREATED AS THE DEFAULT. On an installation where the
    // seed trigger did not run, the organization has no default pipeline — and every lead…
    is_default: pipelines.filter((f) => !f.is_archived).length === 0,
  };

  const { data: createdPipeline, error } = await supabase
    .from("crm_pipelines")
    .insert(row)
    .select("id")
    .single();

  if (error) {
    const conflict = databaseConflict(error as { code?: string }, name, requestId);
    if (conflict) return conflict;
    return fail("internal_error", error.message, 500, { requestId });
  }
  const pipelineId = (createdPipeline as { id: string }).id;

  const { error: stagesError } = await supabase
    .from("crm_stages")
    .insert(initialStages(orgId, pipelineId));

  // ⚠️ COMPENSATION, BECAUSE THESE ARE TWO WRITES WITHOUT A TRANSACTION. A pipeline without stages is
  // a dead board:
  if (stagesError) {
    await supabase
      .from("crm_pipelines")
      .delete()
      .eq("id", pipelineId)
      .eq("organization_id", orgId);
    return fail(
      "internal_error",
      `Couldn't create the stages of «${name}». Nothing was saved — try again.`,
      500,
      { requestId, details: { erro: stagesError.message } },
    );
  }

  void audit({
    action: "pipeline.created",
    actorUserId: authz.user.id,
    organizationId: orgId,
    resourceType: "crm_pipeline",
    resourceId: pipelineId,
    requestId,
    metadata: { name, slug: row.slug, is_default: row.is_default },
  });

  // Read back instead of echoing the request: the UI shows what is in the database.
  try {
    const refreshedPipelines = await readPipelines(supabase, orgId);
    return ok(body(refreshedPipelines), { status: 201, requestId });
  } catch (err) {
    return fail("internal_error", (err as Error).message, 500, { requestId });
  }
}
