/**
 * GET /api/v1/metrics/metas — the month's goal and the progress against it
 * (issue #3025, slice 1).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { translate } from "@/lib/i18n/dicionario";
import { type DealWithValue, splitPeriodValues } from "@/lib/metrics/period-values";
import { readPaginated } from "@/lib/supabase/page";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** The only indicator in this slice: number of won sales. */
const SLICE_INDICATOR = "vendas_ganhas";
const DB_SLICE_METRIC = "won_sales";

const querySchema = z.object({
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
});

interface MetaCrua {
  id: string;
  period: string;
  metric: string;
  pipeline_id: string | null;
  target: number | string;
}

interface RawRow {
  id: string;
  name: string;
}

/** The 1st day of the requested window's month, as `YYYY-MM-01`. */
function firstDayOfMonth(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  // Agent floor: the attendant sees the company's goal — it's the number their screen
  // shows. Writing is what requires manager (table policy + Server Action).
  const authz = await requireRole("agent", { requestId, resource: "metrics" });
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
    : new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), 1));
  if (from.getTime() >= to.getTime()) {
    return fail("validation_failed", t("Invalid window: 'from' must be before 'to'."), 422, {
      requestId,
    });
  }
  const de = from.toISOString();
  const until = to.toISOString();
  // The month comes from the window's TEXT when it was requested (the string carries the requester's
  // timezone); without `from`, it falls back to the server's current month.
  const period = parsed.data.from
    ? firstDayOfMonth(parsed.data.from)
    : `${de.slice(0, 7)}-01`;

  const supabase = await createClient();
  const orgId = activeOrg.orgId;

  // The MONTH's goals (the window's) in the active organization. `pipeline_id is null` is
  // the company goal and comes first;
  const { data: rawGoals, error: goalsError } = await supabase
    .from("crm_goals")
    .select("id, period, metric, pipeline_id, target")
    .eq("organization_id", orgId)
    .eq("period", period)
    .eq("metric", DB_SLICE_METRIC);
  if (goalsError) {
    return fail("internal_error", `crm_goals: ${goalsError.message}`, 500, { requestId });
  }
  const goals = (rawGoals ?? []) as MetaCrua[];

  const pipelinesWithGoal = goals.map((m) => m.pipeline_id).filter((p): p is string => Boolean(p));
  let pipelineNames = new Map<string, string>();
  if (pipelinesWithGoal.length > 0) {
    const { data: pipelines, error } = await supabase
      .from("crm_pipelines")
      .select("id, name")
      .eq("organization_id", orgId);
    if (error) return fail("internal_error", `crm_pipelines: ${error.message}`, 500, { requestId });
    pipelineNames = new Map(((pipelines ?? []) as RawRow[]).map((f) => [f.id, f.name]));
  }

  const output: Array<Record<string, unknown>> = [];
  for (const goal of goals) {
    const target = Number(goal.target);
    // A row impossible per the schema (`crm_goals_positive_target`, `target > 0`):
    if (!Number.isInteger(target) || target <= 0) {
      return fail(
        "internal_error",
        `crm_goals: invalid target (${String(goal.target)}) in goal ${goal.id}`,
        500,
        { requestId },
      );
    }

    let query = supabase
      .from("crm_leads")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .eq("status", "won")
      .gte("closed_at", de)
      .lt("closed_at", until);
    if (goal.pipeline_id) query = query.eq("pipeline_id", goal.pipeline_id);

    const { count, error } = await query;
    if (error) return fail("internal_error", `crm_leads: ${error.message}`, 500, { requestId });
    const actual = count ?? 0;

    output.push({
      id: goal.id,
      escopo: goal.pipeline_id ? "funil" : "empresa",
      pipeline_id: goal.pipeline_id,
      pipeline_nome: goal.pipeline_id ? (pipelineNames.get(goal.pipeline_id) ?? null) : null,
      alvo: target,
      realizado: actual,
      percentual: Math.round((actual / target) * 100),
      // "How much is left" is never negative: exceeding the goal doesn't become debt.
      falta: Math.max(0, target - actual),
      atingida: actual >= target,
    });
  }

  // After the loop on purpose: the FIRST read of `crm_leads` in this route
  // is still the `head` count:
  const valuesRead = await readPaginated<DealWithValue>((start, end, count) =>
    supabase
      .from("crm_leads")
      .select(
        "status, closed_at, currency, value_cents, recurring_value_cents, recurring_period",
        count ? { count: "exact" } : undefined,
      )
      .eq("organization_id", orgId)
      .eq("status", "won")
      .gte("closed_at", de)
      .lt("closed_at", until)
      .order("closed_at", { ascending: false })
      .order("id", { ascending: false })
      .range(start, end),
  );
  if (valuesRead.erro) {
    return fail("internal_error", `crm_leads: period values: ${valuesRead.erro}`, 500, {
      requestId,
    });
  }
  const periodValues = splitPeriodValues({
    negocios: valuesRead.linhas,
    janela: { from: de, to: until },
    moedaDaOrganizacao: activeOrg.currency ?? null,
    truncado: valuesRead.truncado,
  });

  const withoutGoal = output.length === 0;

  return ok(
    {
      window: { from: de, to: until },
      periodo: period,
      indicador: SLICE_INDICATOR,
      metas: output,
      // Two SEPARATE parts (never a total): the panel shows both side
      // by side, and the org without recurrence gets zero in both with nothing changing.
      valores_do_periodo: periodValues,
      motivo: withoutGoal ? "sem_meta" : null,
      explicacao: withoutGoal
        ? t(
            "The company hasn't set this month's goal yet. Whoever manages it can register it in Settings › Sales goal — from then on this screen shows how much has been done and how much is left.",
          )
        : null,
    },
    { requestId },
  );
}
