/**
 * GET /api/v1/pipelines/exportar — exports the active organization's
 * PIPELINES and stages as a file (issue #1995, part 2).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { translate } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";
import { TETO_DE_ITENS_DO_BLUEPRINT } from "@/lib/templates/blueprint";
import {
  blueprintDeFunis,
  nomeDoArquivoDeFunis,
  type EtapaExportavel,
  type FunilExportavel,
} from "@/lib/templates/blueprint-de-funis";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  const authz = await requireRole("manager", {
    requestId,
    resource: "crm_pipelines",
  });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  const supabase = await createClient();
  const { data: pipelines, error } = await supabase
    .from("crm_pipelines")
    .select("id, name, description, position")
    .eq("organization_id", authz.org.orgId)
    // Archived pipelines are history at the destination, not configuration.
    .eq("is_archived", false)
    .order("position", { ascending: true })
    .order("id", { ascending: true })
    // Read one above the limit to detect overflow without scanning the entire table.
    .limit(TETO_DE_ITENS_DO_BLUEPRINT + 1);

  if (error) {
    return fail("internal_error", t("Error exporting pipelines."), 500, { requestId });
  }

  const pipelineRows = (pipelines ?? []) as unknown as FunilExportavel[];

  // An empty file is not a blueprint: there would be nothing to apply, and the
  // UI would report "imported zero" as though the operation succeeded.
  if (pipelineRows.length === 0) {
    return fail("state_conflict", t("There are no pipelines to export."), 409, { requestId });
  }

  // The importer would reject a file above the limit, so reject it here.
  if (pipelineRows.length > TETO_DE_ITENS_DO_BLUEPRINT) {
    return fail(
      "state_conflict",
      t(
        "The blueprint carries up to 200 pipelines, and this organization has more than that. Nothing was exported.",
      ),
      409,
      { requestId, details: { teto: TETO_DE_ITENS_DO_BLUEPRINT } },
    );
  }

  const { data: stages, error: stagesError } = await supabase
    .from("crm_stages")
    .select("pipeline_id, name, color, is_won, is_lost, position")
    .eq("organization_id", authz.org.orgId)
    .eq("is_archived", false)
    .in(
      "pipeline_id",
      pipelineRows.map((pipeline) => pipeline.id),
    )
    // Board order is the information most often lost in a migration.
    .order("position", { ascending: true })
    .order("id", { ascending: true });

  if (stagesError) {
    return fail("internal_error", t("Error exporting pipelines."), 500, { requestId });
  }

  const stageRows = (stages ?? []) as unknown as EtapaExportavel[];
  const stageCountsByPipeline = new Map<string, number>();
  for (const stage of stageRows) {
    stageCountsByPipeline.set(stage.pipeline_id, (stageCountsByPipeline.get(stage.pipeline_id) ?? 0) + 1);
  }

  // A pipeline without ACTIVE stages is unusable at the destination, and the
  // importer rejects it with reason `itens`, so do not export it.
  if (pipelineRows.some((pipeline) => (stageCountsByPipeline.get(pipeline.id) ?? 0) === 0)) {
    return fail(
      "state_conflict",
      t(
        "There's a pipeline without active stages in this organization, and the pipelines blueprint doesn't create a board without columns. Nothing was exported.",
      ),
      409,
      { requestId },
    );
  }

  if ([...stageCountsByPipeline.values()].some((total) => total > TETO_DE_ITENS_DO_BLUEPRINT)) {
    return fail(
      "state_conflict",
      t(
        "The blueprint carries up to 200 stages per pipeline, and this organization has a pipeline with more than that. Nothing was exported.",
      ),
      409,
      { requestId, details: { teto: TETO_DE_ITENS_DO_BLUEPRINT } },
    );
  }

  const blueprint = blueprintDeFunis(pipelineRows, stageRows);

  await audit({
    action: "pipeline.exported",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "crm_pipeline",
    resourceId: null,
    requestId,
    metadata: {
      // Count pipelines and stages; never include their names.
      total: blueprint.itens.length,
      etapas: stageRows.length,
      versao: blueprint.versao,
      tipo: blueprint.tipo,
    },
  });

  return new Response(JSON.stringify(blueprint, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${nomeDoArquivoDeFunis()}"`,
      "Cache-Control": "no-store",
      "X-Request-Id": requestId,
    },
  });
}
