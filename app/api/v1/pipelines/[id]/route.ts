import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * PATCH/DELETE /api/v1/pipelines/[id] — rename, describe, reorder, set as
 * default, archive, and (only when safe) delete a pipeline.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import {
  nameTakenByActivePipeline,
  canDeletePermanently,
  posicaoEntre,
  exclusiveFlagUpdates,
  defaultUpdates,
  validateArchiving,
  validatePipelineName,
  type EditablePipeline,
} from "@/lib/pipelines/pipeline-editing";
import { createClient } from "@/lib/supabase/server";

import { databaseConflict, body, readDependencies, readPipelines } from "../_pipelines";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

/**
 * `depois_de` identifies the neighbor ABOVE (`null` = first in the list), not
 * a numeric position:
 */
const bodySchema = z
  .object({
    name: z.string().min(1).max(80).optional(),
    description: z.string().max(280).nullable().optional(),
    is_default: z.boolean().optional(),
    /**
     * ⚠️ `false` IS ACCEPTED HERE, unlike `is_default: false` — the
     * difference is deliberate, not an oversight.
     */
    is_client_pipeline: z.boolean().optional(),
    /**
     * UNARCHIVING (#979). The schema accepts `true`, but the handler
     * deliberately rejects `is_archived: true`.
     */
    is_archived: z.boolean().optional(),
    depois_de: z.string().min(1).nullable().optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: "Nothing to change." });

type PipelinePatch = {
  name?: string;
  description?: string | null;
  position?: number;
  is_default?: boolean;
  is_client_pipeline?: boolean;
  is_archived?: boolean;
};

export async function PATCH(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "crm_pipelines" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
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
    return fail("unprocessable_entity", t("I didn't understand what to change in this pipeline."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const requestedChanges = parsed.data;

  const supabase = await createClient();

  let pipelines: EditablePipeline[];
  try {
    pipelines = await readPipelines(supabase, orgId);
  } catch (err) {
    return fail("internal_error", (err as Error).message, 500, { requestId });
  }

  // A pipeline from another organization is rejected HERE, before any write:
  // `lerFunis` filters by `organization_id`, so it never appears in this list.
  const target = pipelines.find((f) => f.id === pipelineId);
  if (!target) return fail("not_found", t("Pipeline not found."), 404, { requestId });

  // ⚠️ ARCHIVING BELONGS TO `DELETE`, NOT HERE — it counts dependencies first
  // (`validarArquivamento`), whereas this handler does not count any.
  if (requestedChanges.is_archived === true) {
    return fail(
      "unprocessable_entity",
      `To archive «${target.name}», use the Archive option in the pipeline list — it first checks whether any form or automation still sends deals to it. Here you can only unarchive.`,
      422,
      { requestId },
    );
  }

  // ⚠️ ARCHIVED PIPELINES CANNOT BE EDITED — the guard stays, but the REASON
  // previously given here was wrong.
  const onlyUnarchives = requestedChanges.is_archived === false && Object.keys(requestedChanges).length === 1;
  if (target.is_archived && !onlyUnarchives) {
    return fail(
      "state_conflict",
      `The «${target.name}» pipeline is archived and is no longer in your list. Unarchive it before editing.`,
      409,
      { requestId },
    );
  }

  if (requestedChanges.name !== undefined) {
    const validation = validatePipelineName(requestedChanges.name, pipelines, pipelineId);
    if (!validation.ok) return fail("unprocessable_entity", validation.erro, 422, { requestId });
  }

  // ⚠️ THE DEFAULT MOVES; IT IS NOT REMOVED — the same rule as marking a stage
  // as won.
  if (requestedChanges.is_default === false) {
    return fail(
      "unprocessable_entity",
      `«${target.name}» is the default pipeline and the organization needs one. Mark ANOTHER pipeline as default — the default moves, it isn't deleted.`,
      422,
      { requestId },
    );
  }

  const targetPatch: PipelinePatch = {};
  if (requestedChanges.name !== undefined) targetPatch.name = requestedChanges.name.trim();
  if (requestedChanges.description !== undefined) {
    targetPatch.description = requestedChanges.description?.trim() || null;
  }

  // Unarchiving is a SIMPLE update: no index entry to claim (neither the slug
  // nor the default index is partial on `is_archived`, so the pipeline already holds its place).
  const unarchives = requestedChanges.is_archived === false && target.is_archived;
  if (unarchives) {
    targetPatch.is_archived = false;

    // #2559 — UNARCHIVING ALSO CHECKS THE NAME. A combined request
    // (unarchive + rename) is intentionally rejected above, so check it here.
    const existingName = nameTakenByActivePipeline(pipelines, pipelineId);
    if (existingName) {
      return fail(
        "state_conflict",
        t("A pipeline named «{nome}» already exists. Rename one of the two before you unarchive this pipeline.").replace(
          "{nome}",
          existingName,
        ),
        409,
        { requestId },
      );
    }
  }

  if (requestedChanges.depois_de !== undefined) {
    // Only active pipelines determine the order: archived ones do not take a place in the list.
    const activePipelines = pipelines.filter((f) => !f.is_archived && f.id !== pipelineId);
    const i = requestedChanges.depois_de === null ? -1 : activePipelines.findIndex((f) => f.id === requestedChanges.depois_de);
    if (requestedChanges.depois_de !== null && i < 0) {
      return fail(
        "unprocessable_entity",
        t("The pipeline you chose as a neighbor is no longer in the list. Reload the page."),
        422,
        { requestId },
      );
    }
    const position = posicaoEntre(activePipelines[i]?.position ?? null, activePipelines[i + 1]?.position ?? null);
    // `posicaoEntre` returns NaN for neighbors with the SAME position (the list
    // needs rebalancing). NaN becomes `null` in JSON and the column is NOT NULL:
    if (!Number.isFinite(position)) {
      return fail(
        "state_conflict",
        t("The pipelines in this list are tied in sort order. Reload the page and move the pipeline somewhere else."),
        409,
        { requestId },
      );
    }
    targetPatch.position = position;
  }

  // Setting the default may require TWO updates (clear the old one, then claim its place).
  const updates: Array<{ pipelineId: string; patch: PipelinePatch }> =
    requestedChanges.is_default === true
      ? defaultUpdates(pipelines, pipelineId)
      : requestedChanges.is_client_pipeline === true
        ? exclusiveFlagUpdates(pipelines, pipelineId, "is_client_pipeline")
        : [];

  // Turning it off is a SIMPLE update: no old value to clear and no index entry
  // to claim. It goes in the target patch, just like name and description.
  if (requestedChanges.is_client_pipeline === false) targetPatch.is_client_pipeline = false;
  if (Object.keys(targetPatch).length > 0) {
    const i = updates.findIndex((u) => u.pipelineId === pipelineId);
    if (i >= 0) updates[i] = { pipelineId, patch: { ...updates[i]!.patch, ...targetPatch } };
    else updates.push({ pipelineId, patch: targetPatch });
  }

  // ⚠️ SEQUENTIALLY, IN THE ORDER RETURNED BY `updatesDePadrao`.
  // `uniq_crm_pipelines_org_default` is immediate (not deferrable):
  for (const u of updates) {
    const { error } = await supabase
      .from("crm_pipelines")
      .update(u.patch)
      .eq("id", u.pipelineId)
      .eq("organization_id", orgId);
    if (!error) continue;

    const name = pipelines.find((f) => f.id === u.pipelineId)?.name ?? target.name;
    const conflict = databaseConflict(error as { code?: string }, name, requestId);
    if (conflict) return conflict;
    return fail("internal_error", error.message, 500, { requestId });
  }

  if (updates.length > 0) {
    void audit({
      // Unarchiving has its OWN code, mirroring `pipeline.archived`
      // emitted by DELETE:
      action: unarchives ? "pipeline.unarchived" : "pipeline.updated",
      actorUserId: authz.user.id,
      organizationId: orgId,
      resourceType: "crm_pipeline",
      resourceId: pipelineId,
      requestId,
      metadata: { pedido: requestedChanges, updates },
    });
  }

  try {
    return ok(body(await readPipelines(supabase, orgId)), { requestId });
  } catch (err) {
    return fail("internal_error", (err as Error).message, 500, { requestId });
  }
}

export async function DELETE(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "crm_pipelines" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const orgId = authz.org.orgId;

  const { id: pipelineId } = await ctx.params;
  const permanent = req.nextUrl.searchParams.get("definitivo") === "1";

  const supabase = await createClient();

  let pipelines: EditablePipeline[];
  try {
    pipelines = await readPipelines(supabase, orgId);
  } catch (err) {
    return fail("internal_error", (err as Error).message, 500, { requestId });
  }
  const target = pipelines.find((f) => f.id === pipelineId);
  if (!target) return fail("not_found", t("Pipeline not found."), 404, { requestId });

  let deps;
  try {
    deps = await readDependencies(supabase, orgId, pipelineId);
  } catch (err) {
    return fail("internal_error", (err as Error).message, 500, { requestId });
  }

  const validation = permanent
    ? canDeletePermanently(pipelines, pipelineId, deps)
    : validateArchiving(pipelines, pipelineId, deps);
  if (!validation.ok) {
    // The COUNT GOES IN `details`, not just the message: the UI can say "this
    // pipeline has N deals" without extracting the number with a regex.
    return fail("unprocessable_entity", t(validation.erro).replace("{nome}", target.name), 422, {
      requestId,
      details: {
        negocios: deps.negocios,
        fontes_de_webhook: deps.fontesDeWebhook,
        automacoes: deps.regrasAtivas,
      },
    });
  }

  const { error } = permanent
    ? await supabase.from("crm_pipelines").delete().eq("id", pipelineId).eq("organization_id", orgId)
    : await supabase
        .from("crm_pipelines")
        .update({ is_archived: true })
        .eq("id", pipelineId)
        .eq("organization_id", orgId);

  if (error) {
    const conflict = databaseConflict(error as { code?: string }, target.name, requestId);
    if (conflict) return conflict;
    return fail("internal_error", error.message, 500, { requestId });
  }

  void audit({
    action: permanent ? "pipeline.deleted" : "pipeline.archived",
    actorUserId: authz.user.id,
    organizationId: orgId,
    resourceType: "crm_pipeline",
    resourceId: pipelineId,
    requestId,
    metadata: { name: target.name, slug: target.slug, negocios: deps.negocios },
  });

  try {
    return ok(body(await readPipelines(supabase, orgId)), { requestId });
  } catch (err) {
    return fail("internal_error", (err as Error).message, 500, { requestId });
  }
}
