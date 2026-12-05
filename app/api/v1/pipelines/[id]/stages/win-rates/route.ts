import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { translate } from "@/lib/i18n/dicionario";
import {
  MINIMO_DE_CASOS,
  calcularTaxas,
  type AtividadeDaEtapa,
  type Janela,
} from "@/lib/metrics/taxa-da-etapa";
import {
  agregarPorEtapa,
  type EtapaMedida,
  type LeadEmMedicao,
} from "@/lib/metrics/tempo-da-etapa";
import { createClient } from "@/lib/supabase/server";

/**
 * GET /api/v1/pipelines/[id]/stages/win-rates — the historical win rate for
 * EACH stage, with its sample (issue #1753).
 */
export const dynamic = "force-dynamic";

/** Default from the issue: the last 12 months. */
const DEFAULT_DAYS = 365;
const MAX_DAYS = 3650;

/**
 * Read limit: up to 10 pages of 1,000. `crm_lead_activities` is the busiest
 * table in the product, and a pipeline can exceed this many rows in the window.
 */
const PAGE_SIZE = 1000;
const MAX_PAGES = 10;

/** Read limit for deals currently IN the stage (#2032). */
const DEAL_LIMIT = 1000;

/** A stage measured for its CURRENT occupants — one row in `tempo_na_etapa`. */
interface StageTimeRow {
  etapa_id: string;
  quantidade: number;
  /** Mean hours in the stage; `null` only when the stage is empty. */
  horas_media: number | null;
  /** Median hours; a mean skewed by a deal stuck for months is not a substitute. */
  horas_mediana: number | null;
  /** Show the sample: how many use the timestamp and how many use the fallback. */
  com_carimbo: number;
  sem_carimbo: number;
}

/** Response block. It deliberately includes `medida` and `base`: */
interface StageTimeBlock {
  medida: "etapa atual";
  ancora: string;
  base: string;
  amostra: number;
  limite: number;
  truncado: boolean;
  etapas: StageTimeRow[];
}

function emptyStageTime(): StageTimeBlock {
  return {
    medida: "etapa atual",
    ancora: "crm_leads.stage_changed_at (created_at de reserva)",
    base: "deals that are in the stage NOW — outside the window of days",
    amostra: 0,
    limite: DEAL_LIMIT,
    truncado: false,
    etapas: [],
  };
}

/** Hours to one decimal place like the other metrics; `null` stays `null`. */
function roundHours(value: number | null): number | null {
  if (value === null) return null;
  return Math.round(value * 10) / 10;
}

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export async function GET(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "pipeline_stages" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { id } = await ctx.params;

  const rawDays = Number(req.nextUrl.searchParams.get("dias"));
  const days = Number.isInteger(rawDays) && rawDays >= 1 && rawDays <= MAX_DAYS ? rawDays : DEFAULT_DAYS;
  const now = new Date();
  const windowStart = new Date(now.getTime() - days * 86400000);
  const window: Janela = { inicio: windowStart.toISOString(), fim: now.toISOString() };

  const supabase = await createClient();

  // Pipeline stages carry BOTH roles: the calculation uses the won and lost
  // stages to determine what counts as closed.
  const { data: stages, error: stagesError } = await supabase
    .from("crm_stages")
    .select("id, is_won, is_lost, position")
    .eq("organization_id", authz.org.orgId)
    .eq("pipeline_id", id)
    .eq("is_archived", false)
    .order("position", { ascending: true });
  if (stagesError) return fail("internal_error", t("Failed to list stages."), 500, { requestId });

  // There is nothing to count for a pipeline without stages (or from another
  // organization), so do not read its history or deals.
  if (!stages?.length) {
    return ok(
      {
        inicio: window.inicio,
        fim: window.fim,
        dias: days,
        truncado: false,
        minimo_de_casos: MINIMO_DE_CASOS,
        taxas: [],
        tempo_na_etapa: emptyStageTime(),
      },
      { requestId },
    );
  }

  // Indexed by `idx_lead_activities_org_type_perf` (organization_id, type,
  // performed_at).
  const historyRows: AtividadeDaEtapa[] = [];
  let totalInWindow: number | null = null;
  let reachedEnd = false;
  for (let page = 0; page < MAX_PAGES && !reachedEnd; page++) {
    const pageStart = historyRows.length;
    const { data, error, count } = await supabase
      .from("crm_lead_activities")
      .select("lead_id, payload, performed_at", page === 0 ? { count: "exact" } : undefined)
      .eq("organization_id", authz.org.orgId)
      .eq("type", "stage_changed")
      .gte("performed_at", window.inicio)
      .lte("performed_at", window.fim)
      .order("performed_at", { ascending: false })
      .order("id", { ascending: false })
      .range(pageStart, pageStart + PAGE_SIZE - 1);
    if (error) {
      return fail("internal_error", t("Failed to read the stage history."), 500, { requestId });
    }
    if (page === 0) totalInWindow = count;
    const batch = data ?? [];
    historyRows.push(...batch);
    reachedEnd = batch.length === 0 || (totalInWindow !== null && historyRows.length >= totalInWindow);
  }

  // The CURRENT STAGE (#2032) uses a SEPARATE read: it answers a different
  // question about a different population.
  const openStageIds = stages.filter((e) => !e.is_won && !e.is_lost).map((e) => e.id);
  const { data: deals, error: dealsError } = openStageIds.length
    ? await supabase
        .from("crm_leads")
        .select("stage_id, stage_changed_at, created_at")
        .eq("organization_id", authz.org.orgId)
        .eq("pipeline_id", id)
        .in("stage_id", openStageIds)
        .limit(DEAL_LIMIT)
    : { data: [], error: null };
  if (dealsError) {
    return fail("internal_error", t("Failed to read the deals in the stages."), 500, { requestId });
  }

  const openStageIdSet = new Set(openStageIds);
  // `created_at` is NOT NULL and `stage_changed_at` has had a default and
  // backfill since migration 0071.
  const measuredDeals: LeadEmMedicao[] = ((deals ?? []) as Array<{
    stage_id: string | null;
    stage_changed_at: string | null;
    created_at: string;
  }>)
    .filter((n) => typeof n.stage_id === "string" && openStageIdSet.has(n.stage_id))
    .map((n) => ({
      stage_id: n.stage_id,
      stage_changed_at: n.stage_changed_at,
      created_at: n.created_at,
    }));

  // Use one clock: `window.fim` is the time already reported as "now".
  // Two `new Date()` calls would measure the same screen at different times.
  const measurements: StageTimeRow[] = agregarPorEtapa(measuredDeals, new Date(window.fim))
    .filter((m): m is EtapaMedida => m.stageId !== null && openStageIdSet.has(m.stageId))
    .map((m) => ({
      etapa_id: m.stageId as string,
      quantidade: m.quantidade,
      horas_media: roundHours(m.horasMedia),
      horas_mediana: roundHours(m.horasMediana),
      com_carimbo: m.comCarimbo,
      sem_carimbo: m.semCarimbo,
    }));

  const stageTime: StageTimeBlock = {
    ...emptyStageTime(),
    amostra: measuredDeals.length,
    truncado: (deals ?? []).length >= DEAL_LIMIT,
    etapas: measurements,
  };

  return ok(
    {
      inicio: window.inicio,
      fim: window.fim,
      dias: days,
      truncado: !reachedEnd,
      minimo_de_casos: MINIMO_DE_CASOS,
      taxas: calcularTaxas(historyRows, stages, window),
      tempo_na_etapa: stageTime,
    },
    { requestId },
  );
}
