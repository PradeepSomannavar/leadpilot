/** GET /api/v1/agenda/datas-dos-negocios?pipeline_id=&campo=&campo_fim=&de=&ate= — deal dates */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { itensDaCamada, type NegocioComDatas } from "@/lib/agenda/datas-dos-negocios";
import { traduzir } from "@/lib/i18n/dicionario";
import { camposDeDataDoNegocio } from "@/lib/leads/campos-do-funil";
import { LIMITE_DO_INTERVALO } from "@/lib/kanban/calendario-do-funil";
import {
  CODIGO_DATA_DE_CALENDARIO_INVALIDA,
  datasDosNegociosQuerySchema,
  recusaDeCalendario,
} from "@/lib/schemas/agenda";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Number of deals read per batch. */
export const NEGOCIOS_POR_LEITURA = 500;

/** `YYYY-MM-DD` minus N days in the plain calendar (no timezone: this is a day, not an instant). */
function daysBefore(day: string, days: number): string {
  const [year, month, d] = day.split("-").map(Number);
  const data = new Date(year!, month! - 1, d!);
  data.setDate(data.getDate() - days);
  const mm = String(data.getMonth() + 1).padStart(2, "0");
  const dd = String(data.getDate()).padStart(2, "0");
  return `${data.getFullYear()}-${mm}-${dd}`;
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "crm_leads" });
  if (!authz.ok) return authz.response;

  const orgId = authz.org.orgId;
  const t = (text: string) => traduzir(text, authz.user.idioma);

  const params = req.nextUrl.searchParams;
  const query = datasDosNegociosQuerySchema.safeParse({
    pipeline_id: params.get("pipeline_id") ?? undefined,
    campo: params.get("campo") ?? undefined,
    campo_fim: params.get("campo_fim") ?? undefined,
    de: params.get("de") ?? undefined,
    ate: params.get("ate") ?? undefined,
  });
  if (!query.success) {
    // A calendar day that does not exist has its own rejection, not
    // `validation_error`:
    if (recusaDeCalendario(query.error)) {
      return fail(CODIGO_DATA_DE_CALENDARIO_INVALIDA, t("Invalid calendar date."), 422, {
        requestId,
        details: query.error.flatten().fieldErrors as Record<string, unknown>,
      });
    }
    // Missing pipeline/field keeps the existing message; everything else is
    // "invalid period" — the same message distinction as the previous manual read.
    const missingSelection = query.error.issues.some(
      (issue) => issue.path[0] === "pipeline_id" || issue.path[0] === "campo",
    );
    return fail(
      "validation_error",
      t(missingSelection ? "Enter the pipeline and the date field." : "Invalid period."),
      422,
      { requestId, details: query.error.flatten().fieldErrors as Record<string, unknown> },
    );
  }
  const { pipeline_id: pipelineId, campo: field, campo_fim: endField, de, ate: through } = query.data;

  const supabase = await createClient();

  // Check the pipeline FIRST: an ID from another tenant returns 404, not an
  // empty list — "does not exist" and "has no deals" are different responses, and …
  const { data: pipeline, error: pipelineError } = await supabase
    .from("crm_pipelines")
    .select("id, name, settings")
    .eq("organization_id", orgId)
    .eq("id", pipelineId)
    .maybeSingle();
  if (pipelineError) return fail("internal_error", pipelineError.message, 500, { requestId });
  if (!pipeline) return fail("resource_not_found", t("Pipeline not found."), 404, { requestId });

  const dateFields = camposDeDataDoNegocio(pipeline.settings);
  const initial = dateFields.find((c) => c.key === field);
  if (!initial) {
    return fail("campo_nao_e_data", t("This date field no longer exists in this pipeline."), 422, {
      requestId,
    });
  }
  const final = endField && endField !== field ? dateFields.find((c) => c.key === endField) : undefined;
  if (endField && endField !== field && !final) {
    return fail("campo_nao_e_data", t("This date field no longer exists in this pipeline."), 422, {
      requestId,
    });
  }

  const { data: stages } = await supabase
    .from("crm_stages")
    .select("id, name")
    .eq("organization_id", orgId)
    .eq("pipeline_id", pipelineId);
  const stageName = new Map(
    ((stages ?? []) as Array<{ id: string; name: string }>).map((e) => [e.id, e.name]),
  );

  const startColumn = `custom_fields->>${field}`;
  const exclusiveEnd = daysBefore(through, -1);

  /** The deals query. */
  const baseQuery = supabase
    .from("crm_leads")
    .select("id, title, pipeline_id, stage_id, custom_fields")
    .eq("organization_id", orgId)
    .eq("pipeline_id", pipelineId)
    .neq("status", "archived")
    .not(startColumn, "is", null)
    .lt(startColumn, exclusiveEnd);

  // The key interpolated into `or` has already passed schema validation and pipeline checks.
  const endColumn = final ? `custom_fields->>${final.key}` : null;
  const inWindow = endColumn
    ? baseQuery
        .gte(startColumn, daysBefore(de, LIMITE_DO_INTERVALO))
        .or(`${startColumn}.gte.${de},and(${endColumn}.gte.${de},${endColumn}.lt.${exclusiveEnd})`)
    : baseQuery.gte(startColumn, de);

  const { data: rows, error: leadsErr } = await inWindow
    .order(startColumn)
    .order("id")
    .limit(NEGOCIOS_POR_LEITURA);
  if (leadsErr) return fail("internal_error", leadsErr.message, 500, { requestId });

  const deals: NegocioComDatas[] = (
    (rows ?? []) as Array<{
      id: string;
      title: string;
      pipeline_id: string;
      stage_id: string | null;
      custom_fields: Record<string, unknown> | null;
    }>
  ).map((row) => ({
    id: row.id,
    titulo: row.title,
    funilId: row.pipeline_id,
    funilNome: pipeline.name,
    etapaNome: row.stage_id ? (stageName.get(row.stage_id) ?? null) : null,
    campos: row.custom_fields ?? {},
  }));

  const items = itensDaCamada(
    deals,
    {
      campo: field,
      rotulo: initial.label,
      campoFim: final ? final.key : null,
      rotuloFim: final ? final.label : null,
      // The middle label comes from the PRODUCT (there is no field for it):
      // the server localizes the word for the reader, as it does for messages …
      rotuloMeio: t("In progress"),
    },
    { de, ate: through },
  );

  return ok(
    { itens: items, truncado: deals.length >= NEGOCIOS_POR_LEITURA },
    { requestId },
  );
}
