/** GET /api/v1/metrics/lost — "Losses" report (issue #1537). */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { translate } from "@/lib/i18n/dicionario";
import { agruparPerdas, type PerdaLinha } from "@/lib/metrics/perdas";

export const dynamic = "force-dynamic";

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
/**
 * Read ceiling: up to 5 pages of 1000, above that the report says it's
 * cut. PAGINATED, not `.limit(5000)`:
 */
const PAGE_SIZE = 1000;
const MAX_PAGES = 5;

const querySchema = z.object({
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
});

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  const authz = await requireRole("manager", { requestId, resource: "metrics" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { org: activeOrg } = authz;

  const url = new URL(req.url);
  const parsed = querySchema.safeParse({
    from: url.searchParams.get("from") ?? undefined,
    to: url.searchParams.get("to") ?? undefined,
  });
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid query."), 422, {
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
      requestId,
    });
  }

  const to = parsed.data.to ? new Date(parsed.data.to) : new Date();
  const from = parsed.data.from
    ? new Date(parsed.data.from)
    : new Date(to.getTime() - THIRTY_DAYS_MS);
  if (from.getTime() >= to.getTime()) {
    return fail("validation_failed", t("Invalid window: 'from' must be before 'to'."), 422, {
      requestId,
    });
  }

  const supabase = createAdminClient();

  const [pipelines, stages] = await Promise.all([
    supabase.from("crm_pipelines").select("id, settings").eq("organization_id", activeOrg.orgId),
    supabase.from("crm_stages").select("id, name").eq("organization_id", activeOrg.orgId),
  ]);

  if (pipelines.error) return fail("internal_error", pipelines.error.message, 500, { requestId });
  if (stages.error) return fail("internal_error", stages.error.message, 500, { requestId });

  // DESCENDING order: if the ceiling cuts, the most RECENT period is left.
  const rows: PerdaLinha[] = [];
  let windowTotal: number | null = null;
  let finished = false;
  for (let page = 0; page < MAX_PAGES && !finished; page++) {
    const start = rows.length;
    const { data, error, count } = await supabase
      .from("crm_leads")
      .select(
        "lost_reason, lost_from_stage_id, value_cents, currency, pipeline_id",
        page === 0 ? { count: "exact" } : undefined,
      )
      .eq("organization_id", activeOrg.orgId)
      .eq("status", "lost")
      .gte("closed_at", from.toISOString())
      .lt("closed_at", to.toISOString())
      .order("closed_at", { ascending: false })
      .order("id", { ascending: false })
      .range(start, start + PAGE_SIZE - 1);
    if (error) return fail("internal_error", error.message, 500, { requestId });
    if (page === 0) windowTotal = count;
    const batch = (data ?? []) as PerdaLinha[];
    rows.push(...batch);
    finished = batch.length === 0 || (windowTotal !== null && rows.length >= windowTotal);
  }

  const settingsByPipeline: Record<string, unknown> = {};
  for (const pipeline of pipelines.data ?? []) settingsByPipeline[pipeline.id] = pipeline.settings;

  const stageNames: Record<string, string> = {};
  for (const stage of stages.data ?? []) stageNames[stage.id] = stage.name;

  const report = agruparPerdas(rows, { settingsPorFunil: settingsByPipeline, etapas: stageNames });

  return ok(
    {
      janela: { from: from.toISOString(), to: to.toISOString() },
      ...report,
      truncado: !finished,
    },
    { requestId },
  );
}
