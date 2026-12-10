
import type { SupabaseClient } from "@supabase/supabase-js";

import { ApiError } from "@/lib/api/types";
import { DEFAULT_FREQUENCY } from "@/lib/leads/value-recorrente";
import { readPaginated } from "@/lib/supabase/pagina";

export type ProbabilitySource = "etapa" | "ia_quando_houver";

export const DEFAULT_SOURCE: ProbabilitySource = "etapa";


export interface ForecastStage {
  id: string;
  name: string;
  is_won: boolean;
  is_lost: boolean;

  win_probability: number | null;
}


export interface LeadDaPrevisao {
  id: string;
  stage_id: string | null;
  status: string;
  value_cents: number | null;
  currency: string | null;
  expected_close_date: string | null;

  recurring_value_cents?: number | null;

  recurring_period?: string | null;

  recurring_months?: number | null;

  ai_probability?: number | null;
}


export interface BucketInstallment {
  bruto_cents: number;
  ponderado_cents: number;
}


export interface Bucket {
  moeda: string;

  bruto_cents: number;

  ponderado_cents: number;

  n: number;

  unico: BucketInstallment;

  recorrente_mensal: BucketInstallment;
}


export interface OutOfMonthRecurrence {
  moeda: string;
  bruto_cents: number;
  ponderado_cents: number;
  n: number;
}


export interface MonthRange extends Bucket {
  /** `"YYYY-MM"`. */
  mes: string;
}

export interface Previsao {
  fonte: ProbabilitySource;

  meses: MonthRange[];

  totais: Bucket[];

  sem_data: Bucket[];

  sem_probabilidade: Bucket[];

  recorrencia_nao_mensal: OutOfMonthRecurrence[];
}

const installmentEmpty = (): BucketInstallment => ({ bruto_cents: 0, ponderado_cents: 0 });

const bucketEmpty = (currency: string): Bucket => ({
  moeda: currency,
  bruto_cents: 0,
  ponderado_cents: 0,
  n: 0,
  unico: installmentEmpty(),
  recorrente_mensal: installmentEmpty(),
});


function sum(target: Bucket, unique: BucketInstallment, monthlyRecurring: BucketInstallment): void {
  target.unico.bruto_cents += unique.bruto_cents;
  target.unico.ponderado_cents += unique.ponderado_cents;
  target.recorrente_mensal.bruto_cents += monthlyRecurring.bruto_cents;
  target.recorrente_mensal.ponderado_cents += monthlyRecurring.ponderado_cents;
  target.bruto_cents += unique.bruto_cents;
  target.ponderado_cents += unique.ponderado_cents;
  target.n += 1;
}


function currencyOf(lead: LeadDaPrevisao): string {
  const raw = (lead.currency ?? "").trim().toUpperCase();
  return raw || "BRL";
}

function within0To100(value: number | null | undefined): number | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(100, Math.round(value)));
}


function cents(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.round(value));
}


function recurrenceOfLead(lead: LeadDaPrevisao): { mensal: number; foraDoMes: number } {
  const value = cents(lead.recurring_value_cents);
  if (value === 0) return { mensal: 0, foraDoMes: 0 };
  const frequency = (lead.recurring_period ?? "").trim() || DEFAULT_FREQUENCY;
  return frequency === DEFAULT_FREQUENCY
    ? { mensal: value, foraDoMes: 0 }
    : { mensal: 0, foraDoMes: value };
}


export function leadProbability(
  lead: LeadDaPrevisao,
  stage: ForecastStage | undefined,
  source: ProbabilitySource,
): number | null {

  if (!stage) return null;

  if (stage.is_won) return 100;
  if (stage.is_lost) return 0;
  if (source === "ia_quando_houver") {
    const ofAi = within0To100(lead.ai_probability);
    if (ofAi !== null) return ofAi;
  }
  return within0To100(stage.win_probability);
}

function accumulate(buckets: Map<string, Bucket>, currency: string): Bucket {
  const existing = buckets.get(currency);
  if (existing) return existing;
  const newValue = bucketEmpty(currency);
  buckets.set(currency, newValue);
  return newValue;
}

const VALID_DATE = /^\d{4}-\d{2}-\d{2}$/;


export function previsao(
  leadsOpenItems: readonly LeadDaPrevisao[],
  stages: readonly ForecastStage[],
  options: { fonte: ProbabilitySource },
): Previsao {
  const source = options.fonte === "ia_quando_houver" ? "ia_quando_houver" : "etapa";
  const byId = new Map(stages.map((e) => [e.id, e]));

  const months = new Map<string, MonthRange>();
  const totals = new Map<string, Bucket>();
  const withoutData = new Map<string, Bucket>();
  const withoutProbability = new Map<string, Bucket>();
  const nonMonthlyRecurrence = new Map<string, OutOfMonthRecurrence>();

  for (const lead of leadsOpenItems) {
    if (lead.status !== "open") continue;

    const currency = currencyOf(lead);
    const raw = Math.max(0, lead.value_cents ?? 0);
    const { mensal: monthly, foraDoMes: outsideOfMonth } = recurrenceOfLead(lead);
    const prob = leadProbability(
      lead,
      lead.stage_id ? byId.get(lead.stage_id) : undefined,
      source,
    );



    if (outsideOfMonth > 0) {
      const bucketOutside = nonMonthlyRecurrence.get(currency) ?? {
        moeda: currency,
        bruto_cents: 0,
        ponderado_cents: 0,
        n: 0,
      };
      bucketOutside.bruto_cents += outsideOfMonth;
      bucketOutside.ponderado_cents += prob === null ? 0 : Math.round((outsideOfMonth * prob) / 100);
      bucketOutside.n += 1;
      nonMonthlyRecurrence.set(currency, bucketOutside);
    }



    if (prob === null) {
      sum(
        accumulate(withoutProbability, currency),
        { bruto_cents: raw, ponderado_cents: 0 },
        { bruto_cents: monthly, ponderado_cents: 0 },
      );
      continue;
    }



    const unique = { bruto_cents: raw, ponderado_cents: Math.round((raw * prob) / 100) };
    const monthlyRecurring = {
      bruto_cents: monthly,
      ponderado_cents: Math.round((monthly * prob) / 100),
    };

    sum(accumulate(totals, currency), unique, monthlyRecurring);

    const data = lead.expected_close_date;
    if (!data || !VALID_DATE.test(data)) {
      sum(accumulate(withoutData, currency), unique, monthlyRecurring);
      continue;
    }

    const month = data.slice(0, 7);
    const key = `${currency}::${month}`;
    const band = months.get(key) ?? { ...bucketEmpty(currency), mes: month };
    sum(band, unique, monthlyRecurring);
    months.set(key, band);
  }



  const sort = <T extends { moeda: string }>(a: T, b: T) => a.moeda.localeCompare(b.moeda);

  return {
    fonte: source,
    meses: [...months.values()].sort(
      (a, b) => sort(a, b) || a.mes.localeCompare(b.mes),
    ),
    totais: [...totals.values()].sort(sort),
    sem_data: [...withoutData.values()].sort(sort),
    sem_probabilidade: [...withoutProbability.values()].sort(sort),
    recorrencia_nao_mensal: [...nonMonthlyRecurrence.values()].sort(sort),
  };
}


export function forecastSource(settings: unknown): ProbabilitySource {
  const forecastSettings =
    typeof settings === "object" && settings !== null
      ? (settings as Record<string, unknown>).previsao
      : undefined;
  const source =
    typeof forecastSettings === "object" && forecastSettings !== null
      ? (forecastSettings as Record<string, unknown>).fonte
      : undefined;
  return source === "ia_quando_houver" ? "ia_quando_houver" : DEFAULT_SOURCE;
}


export type LoadedForecast = Previsao & { pipeline_id: string; truncado?: true };


export async function loadForecast(
  supabase: SupabaseClient,
  entry: { organizationId: string; pipelineId: string; requestId: string },
): Promise<LoadedForecast> {
  const { organizationId, pipelineId, requestId } = entry;

  const { data: pipeline, error: pipelineErr } = await supabase
    .from("crm_pipelines")
    .select("id, settings")
    .eq("id", pipelineId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (pipelineErr) throw new Error(pipelineErr.message);
  if (!pipeline) throw new ApiError(404, "not_found", undefined, requestId, "Pipeline not found.");

  const source = forecastSource(pipeline.settings);



  const [stagesRes, leadsReadItems, scoresReadItems] = await Promise.all([
    supabase
      .from("crm_stages")
      .select("id, name, is_won, is_lost, win_probability")
      .eq("organization_id", organizationId)
      .eq("pipeline_id", pipelineId)
      .eq("is_archived", false)
      .order("position", { ascending: true }),
    readPaginated<LeadDaPrevisao>((start, end, count) =>
      supabase
        .from("crm_leads")
        .select<string, LeadDaPrevisao>(
          "id, stage_id, status, value_cents, currency, expected_close_date, " +
            "recurring_value_cents, recurring_period, recurring_months",
          count ? { count: "exact" } : undefined,
        )
        .eq("organization_id", organizationId)
        .eq("pipeline_id", pipelineId)
        .eq("status", "open")
        .order("id", { ascending: true })
        .range(start, end),
    ),


    source === "ia_quando_houver"
      ? readPaginated<{ lead_id: string; ai_probability: number | null }>((start, end, count) =>
          supabase
            .from("crm_lead_scores")
            .select<string, { lead_id: string; ai_probability: number | null }>(
              "lead_id, ai_probability, crm_leads!inner(pipeline_id, status)",
              count ? { count: "exact" } : undefined,
            )
            .eq("organization_id", organizationId)
            .eq("crm_leads.pipeline_id", pipelineId)
            .eq("crm_leads.status", "open")
            .order("lead_id", { ascending: true })
            .range(start, end),
        )
      : Promise.resolve({ linhas: [], truncado: false, erro: null }),
  ]);

  if (stagesRes.error) throw new Error(stagesRes.error.message);
  if (leadsReadItems.erro) throw new Error(leadsReadItems.erro);
  if (scoresReadItems.erro) throw new Error(scoresReadItems.erro);

  const probabilitiesOfAi = new Map<string, number | null>();
  for (const row of scoresReadItems.linhas) {
    probabilitiesOfAi.set(row.lead_id, row.ai_probability);
  }

  const stages = (stagesRes.data ?? []) as unknown as ForecastStage[];
  const leads = leadsReadItems.linhas.map((l) => ({
    ...l,
    ai_probability: probabilitiesOfAi.get(l.id) ?? null,
  }));



  const truncated = leadsReadItems.truncado || scoresReadItems.truncado;

  return {
    pipeline_id: pipeline.id,
    ...previsao(leads, stages, { fonte: source }),
    ...(truncated ? { truncado: true as const } : {}),
  };
}
