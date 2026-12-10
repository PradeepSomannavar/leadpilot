/**
 * POST /api/v1/pipelines/importar — applies a PIPELINE blueprint to the
 * active organization (issue #1995, part 2).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { readSizeLimitedBody } from "@/lib/api/corpo-com-teto";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { outputBranding } from "@/lib/branding/saida";
import { translate } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { slugFromName } from "@/lib/leads/stage-editing";
import { posicaoEntre, pipelineSlug, type EditablePipeline } from "@/lib/pipelines/pipeline-editing";
import { createClient } from "@/lib/supabase/server";
import { BLUEPRINT_ITEM_CAP, type RejectionReason } from "@/lib/templates/blueprint";
import {
  STAGE_POSITION_STEP,
  isPipelineAlreadyApplied,
  readPipelineBlueprint,
  copyName,
  type PipelineBlueprintStage,
  type DestinationPipeline,
} from "@/lib/templates/blueprint-de-funis";
import { readPipelines } from "../_pipelines";

export const dynamic = "force-dynamic";

/**
 * 2 MB, the same limit as quick reply imports. A file with 200 pipelines ×
 * 200 stages fits comfortably.
 */
const MAX_SIZE = 2 * 1024 * 1024;

/**
 * Each rejection reason has its own message. The first three are the SAME as
 * in quick reply imports because they concern the envelope, not the type.
 */
function rejectionMessage(motivo: RejectionReason): string {
  switch (motivo) {
    case "formato":
      return "This file isn't a {marca} blueprint.";
    case "versao":
      return "This blueprint is from another version of the format — this installation reads version 1.";
    case "tipo":
      return "This blueprint isn't for pipelines.";
    case "itens":
      return "The file has invalid pipelines: check the quantity (from 1 to 200), the pipeline name (up to 80), the description (up to 280) and the stages (from 1 to 200 per pipeline, with names up to 80).";
  }
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", {
    requestId,
    resource: "crm_pipelines",
  });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const orgId = authz.org.orgId;

  // The limit applies to BYTES read, with or without `content-length`.
  const body = await readSizeLimitedBody(req, MAX_SIZE, {
    requestId,
    idioma: authz.user.idioma,
    acimaDoTeto: t("The file is over 2 MB."),
  });
  if (!body.ok) return body.response;
  const text = await body.corpo.text();

  let bruto: unknown;
  try {
    bruto = JSON.parse(text);
  } catch {
    return fail("invalid_request", t("The file isn't valid JSON."), 400, { requestId });
  }

  const parsedBlueprint = readPipelineBlueprint(bruto);
  if (!parsedBlueprint.ok) {
    // Resolve branding only when the rejection mentions it (format), as in
    // quick reply imports:
    const branding = parsedBlueprint.motivo === "formato" ? (await outputBranding(orgId)).nome : "";
    const recusa = t(rejectionMessage(parsedBlueprint.motivo)).replace("{marca}", branding);
    return fail("validation_failed", recusa, 422, {
      requestId,
      details: parsedBlueprint.detalhes,
    });
  }

  const supabase = await createClient();
  // Users see this message; the database error goes into the log, never the response.
  const falhou = (contexto: string, detalhe: string | undefined) => {
    logger.error(`pipelines.importar.${contexto}`, { requestId, orgId, detail: detalhe });
    return fail("internal_error", t("I couldn't import the pipelines blueprint. Nothing was applied."), 500, {
      requestId,
    });
  };

  let pipelines: EditablePipeline[];
  try {
    pipelines = await readPipelines(supabase, orgId);
  } catch (err) {
    return falhou("ler_funis", (err as Error).message);
  }

  // Read the destination's ACTIVE stages to identify pipelines already applied.
  const { data: destinationStages, error: readError } = await supabase
    .from("crm_stages")
    .select("pipeline_id, name, color, is_won, is_lost")
    .eq("organization_id", orgId)
    .eq("is_archived", false)
    .order("position", { ascending: true });
  if (readError) return falhou("ler_etapas", readError.message);

  const stagesByPipeline = new Map<string, PipelineBlueprintStage[]>();
  for (const stage of (destinationStages ?? []) as Array<{
    pipeline_id: string;
    name: string;
    color: string | null;
    is_won: boolean;
    is_lost: boolean;
  }>) {
    const list = stagesByPipeline.get(stage.pipeline_id) ?? [];
    list.push({ nome: stage.name, cor: stage.color, is_won: stage.is_won, is_lost: stage.is_lost });
    stagesByPipeline.set(stage.pipeline_id, list);
  }
  const destino: DestinationPipeline[] = pipelines.map((pipeline) => ({
    name: pipeline.name,
    is_archived: pipeline.is_archived,
    etapas: stagesByPipeline.get(pipeline.id) ?? [],
  }));

  const createdPipelines: string[] = [];
  let createdStageCount = 0;
  let renomeados = 0;
  let existingCount = 0;

  // Process sequentially: previous entries affect the next name (copy suffix
  // and list order), and there are at most 200 pipelines.
  for (const item of parsedBlueprint.itens) {
    // Reapplying the same file does not create duplicates (see `funilJaAplicado`).
    if (isPipelineAlreadyApplied(item, destino)) {
      existingCount += 1;
      continue;
    }

    const name = copyName(
      item.nome,
      pipelines.map((pipeline) => pipeline.name),
    );
    if (name !== item.nome.trim()) renomeados += 1;

    const pipelineRow = {
      organization_id: orgId,
      name: name,
      description: item.descricao,
      // Archived pipelines still count for slugs: the index is not partial.
      slug: pipelineSlug(
        name,
        pipelines.map((pipeline) => pipeline.slug),
      ),
      // Append to the list: the file does not decide where to insert in the middle.
      position: posicaoEntre(pipelines[pipelines.length - 1]?.position ?? null, null),
      // For an organization without active pipelines, the first import becomes
      // the default — the same rule as POST /pipelines (see the header).
      is_default: pipelines.filter((pipeline) => !pipeline.is_archived).length === 0,
      is_archived: false,
    };

    const { data: createdPipeline, error: pipelineError } = await supabase
      .from("crm_pipelines")
      .insert(pipelineRow)
      .select("id")
      .single();

    if (pipelineError || !createdPipeline) {
      await rollbackCreatedPipelines(supabase, orgId, createdPipelines);
      return falhou("criar_funil", pipelineError?.message);
    }

    const pipelineId = (createdPipeline as { id: string }).id;
    createdPipelines.push(pipelineId);

    // Follow the array order: positions 1000, 2000, …, using the same scale as POST.
    const stageSlugs: string[] = [];
    const stageRows = item.etapas.map((stage, index) => {
      const slug = slugFromName(stage.nome, stageSlugs);
      stageSlugs.push(slug);
      return {
        organization_id: orgId,
        pipeline_id: pipelineId,
        name: stage.nome,
        slug,
        position: (index + 1) * STAGE_POSITION_STEP,
        color: stage.cor,
        is_won: stage.is_won,
        is_lost: stage.is_lost,
        is_archived: false,
      };
    });

    const { error: stagesError } = await supabase.from("crm_stages").insert(stageRows);

    if (stagesError) {
      await rollbackCreatedPipelines(supabase, orgId, createdPipelines);
      return falhou("criar_etapas", stagesError.message);
    }

    createdStageCount += stageRows.length;
    // The next pipeline must account for this one's name and position.
    pipelines = pipelines.concat({
      id: pipelineId,
      name: pipelineRow.name,
      slug: pipelineRow.slug,
      description: pipelineRow.description,
      position: pipelineRow.position,
      is_default: pipelineRow.is_default,
      is_client_pipeline: false,
      is_archived: false,
    });
    destino.push({ name: pipelineRow.name, is_archived: false, etapas: item.etapas });
  }

  // Reapplying without creating anything is not a mutation and is not audited.
  if (createdPipelines.length === 0) {
    return ok({ importados: 0, etapas: 0, renomeados: 0, ja_existiam: existingCount }, { requestId });
  }

  await audit({
    action: "pipeline.imported",
    actorUserId: authz.user.id,
    organizationId: orgId,
    resourceType: "crm_pipeline",
    resourceId: null,
    requestId,
    metadata: {
      // Counts, never names: the audit records what the organization received.
      total: createdPipelines.length,
      etapas: createdStageCount,
      renomeados,
      ja_existiam: existingCount,
      teto: BLUEPRINT_ITEM_CAP,
    },
  });

  return ok(
    { importados: createdPipelines.length, etapas: createdStageCount, renomeados, ja_existiam: existingCount },
    { status: 201, requestId },
  );
}

/** Undoes EVERYTHING this request created, in reverse order. */
async function rollbackCreatedPipelines(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  createdPipelines: readonly string[],
): Promise<void> {
  for (const id of [...createdPipelines].reverse()) {
    await supabase.from("crm_pipelines").delete().eq("id", id).eq("organization_id", orgId);
  }
}
