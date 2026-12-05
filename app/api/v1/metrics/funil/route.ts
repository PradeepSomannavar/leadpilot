/** GET /api/v1/metrics/funil — funnel analysis (issue #1750). */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { translate } from "@/lib/i18n/dicionario";
import {
  type AtividadeDeEtapa,
  type EtapaReferencia,
  type FunilReferencia,
  type LeadDaJanela,
  montarRelatorioDeFunil,
} from "@/lib/metrics/funil";
import { separarValoresDoPeriodo } from "@/lib/metrics/valores-do-periodo";
import { lerPaginado } from "@/lib/supabase/pagina";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

const querySchema = z.object({
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
});

interface RawActivity {
  lead_id: string;
  payload: unknown;
  performed_at: string;
}

interface RawLead {
  id: string;
  pipeline_id: string;
  stage_id: string;
  status: string;
  source: string;
  value_cents: number | null;
  currency: string | null;
  created_at: string;
  closed_at: string | null;
  /** The deal's monthly fee (slice 1 of #3602) — the second part of the period. */
  recurring_value_cents: number | null;
  recurring_period: string | null;
}

/** A jsonb number becomes `null` if it isn't a real number — never NaN. */
function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readCounterMetric(dado: unknown, reason: string | null): unknown {
  const client = (
    dado && typeof dado === "object" ? (dado as { cliente?: unknown }).cliente : null
  ) as Record<string, unknown> | null;
  if (!reason && (!client || typeof client !== "object")) {
    return {
      turnos: null,
      opt_outs: null,
      fonte: "fn_atrito_metrics",
      nota: "Counter-metric not measured: fn_atrito_metrics didn't return the 'cliente' block in this window.",
    };
  }
  if (reason) {
    return { turnos: null, opt_outs: null, fonte: "fn_atrito_metrics", nota: reason };
  }
  return {
    turnos: {
      p50: numberOrNull(client?.turnos_p50),
      p90: numberOrNull(client?.turnos_p90),
      denominador: "requests closed in the window",
    },
    opt_outs: {
      quantidade: numberOrNull(client?.descadastros),
      denominador: "contacts blocked in the window",
    },
    fonte:
      "fn_atrito_metrics (same window; the /api/v1/metrics/atrito route measures the rest of the index)",
    nota: "Doctrine §3.3: the conversion rate is published together with the cost of pushing it — turns until the outcome and opt-outs.",
  };
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  // agent floor (sees their own); RLS guarantees each row's scope.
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
    : new Date(to.getTime() - THIRTY_DAYS_MS);
  if (from.getTime() >= to.getTime()) {
    return fail("validation_failed", t("Invalid window: 'from' must be before 'to'."), 422, {
      requestId,
    });
  }
  const fromIso = from.toISOString();
  const until = to.toISOString();

  const supabase = await createClient();
  const orgId = activeOrg.orgId;

  // Six reads in the same window. The leads one comes in TWO filters (created and
  // closed) and the result is joined by id:
  const [
    activitiesRead,
    createdRead,
    closedRead,
    stagesRes,
    pipelinesRes,
    atritoRes,
  ] = await Promise.all([
    lerPaginado<RawActivity>((offset, limit, withCount) =>
      supabase
        .from("crm_lead_activities")
        .select("lead_id, payload, performed_at", withCount ? { count: "exact" } : undefined)
        .eq("organization_id", orgId)
        .eq("type", "stage_changed")
        .gte("performed_at", fromIso)
        .lt("performed_at", until)
        .order("performed_at", { ascending: false })
        .order("id", { ascending: false })
        .range(offset, limit),
    ),
    lerPaginado<RawLead>((offset, limit, withCount) =>
      supabase
        .from("crm_leads")
        .select(
          "id, pipeline_id, stage_id, status, source, value_cents, currency, created_at, closed_at, recurring_value_cents, recurring_period",
          withCount ? { count: "exact" } : undefined,
        )
        .eq("organization_id", orgId)
        .gte("created_at", fromIso)
        .lt("created_at", until)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(offset, limit),
    ),
    lerPaginado<RawLead>((offset, limit, withCount) =>
      supabase
        .from("crm_leads")
        .select(
          "id, pipeline_id, stage_id, status, source, value_cents, currency, created_at, closed_at, recurring_value_cents, recurring_period",
          withCount ? { count: "exact" } : undefined,
        )
        .eq("organization_id", orgId)
        .gte("closed_at", fromIso)
        .lt("closed_at", until)
        .order("closed_at", { ascending: false })
        .order("id", { ascending: false })
        .range(offset, limit),
    ),
    supabase
      .from("crm_stages")
      .select("id, name, pipeline_id, position")
      .eq("organization_id", orgId),
    supabase.from("crm_pipelines").select("id, name, position").eq("organization_id", orgId),
    supabase.rpc("fn_atrito_metrics", { p_org: orgId, p_from: fromIso, p_to: until }),
  ]);

  for (const [name, error] of [
    ["crm_lead_activities", activitiesRead.erro],
    ["crm_leads: criados", createdRead.erro],
    ["crm_leads: encerrados", closedRead.erro],
  ]) {
    if (error) return fail("internal_error", `${name}: ${error}`, 500, { requestId });
  }
  for (const [name, res] of [
    ["crm_stages", stagesRes],
    ["crm_pipelines", pipelinesRes],
  ] as const) {
    if (res.error)
      return fail("internal_error", `${name}: ${res.error.message}`, 500, { requestId });
  }

  // `stage_changed` has TWO spellings in the repository: the movement routes
  // write `from_stage_id/to_stage_id`;
  const activities: AtividadeDeEtapa[] = activitiesRead.linhas
    .map((a) => {
      const p = (a.payload && typeof a.payload === "object" ? a.payload : {}) as {
        from_stage_id?: string | null;
        to_stage_id?: string | null;
        de?: string | null;
        para?: string | null;
      };
      return {
        lead_id: a.lead_id,
        de: p.from_stage_id ?? p.de ?? null,
        para: p.to_stage_id ?? p.para ?? "",
        quando: a.performed_at,
      };
    })
    .filter((a) => Boolean(a.lead_id) && Boolean(a.para));

  const leadRows = [...createdRead.linhas, ...closedRead.linhas];
  const byId = new Map<string, RawLead>();
  for (const l of leadRows) if (l.id) byId.set(l.id, l);
  const leads: LeadDaJanela[] = [...byId.values()].map((l) => ({
    id: l.id,
    pipeline_id: l.pipeline_id,
    stage_id: l.stage_id,
    status: l.status === "won" || l.status === "lost" ? l.status : "open",
    source: l.source ?? "",
    value_cents: l.value_cents,
    currency: l.currency,
    created_at: l.created_at,
    closed_at: l.closed_at,
  }));

  const stages: EtapaReferencia[] = (
    (stagesRes.data ?? []) as Array<{
      id: string;
      name: string;
      pipeline_id: string;
      position: number | string;
    }>
  ).map((e) => ({
    id: e.id,
    nome: e.name,
    pipeline_id: e.pipeline_id,
    posicao: Number(e.position),
  }));

  const pipelines: FunilReferencia[] = (
    (pipelinesRes.data ?? []) as Array<{
      id: string;
      name: string;
      position: number | string;
    }>
  ).map((f) => ({ id: f.id, nome: f.name, posicao: Number(f.position) }));

  const report = montarRelatorioDeFunil({
    janela: { from: fromIso, to: until },
    atividades: activities,
    leads,
    etapas: stages,
    funis: pipelines,
  });

  const counterMetric = readCounterMetric(
    atritoRes.error ? null : atritoRes.data,
    atritoRes.error ? `Counter-metric not measured in this response: ${atritoRes.error.message}` : null,
  );

  const truncated =
    activitiesRead.truncado || createdRead.truncado || closedRead.truncado;

  // The funnel summed `value_cents` (in the source matrix) and didn't know
  // `recurring_value_cents`:
  const periodValues = separarValoresDoPeriodo({
    negocios: closedRead.linhas,
    janela: { from: fromIso, to: until },
    moedaDaOrganizacao: activeOrg.currency ?? null,
    truncado: closedRead.truncado,
  });

  return ok(
    {
      ...report,
      contra_metrica: counterMetric,
      truncado: truncated,
      valores_do_periodo: periodValues,
    },
    { requestId },
  );
}
