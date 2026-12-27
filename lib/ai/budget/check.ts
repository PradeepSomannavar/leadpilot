
import {
  DEFAULT_THRESHOLD_PCT,
  normalizeBudgetKey,
  normalizeBudgetMode,
  type BudgetKey,
  type BudgetMode,
} from "@/lib/agent-engine/edge/llm/budget";
import { AUDIO_TRANSCRIPTION_POINT } from "@/lib/ai/points/record";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadInstallationBehavior } from "@/lib/installation/behavior-server";

export interface BudgetStatus {
  organization_id: string;

  monthly_limit_cents: number;

  current_month_consumed_cents: number;
  pct: number;
  alarm_threshold_pct: number;

  enforcement_mode: BudgetMode;

  enforcement_effective_at: string | null;

  gasto_incompleto: boolean;

  enforcement_env: BudgetKey;

  blocked_now: boolean;
  current_period_start: string;
  last_alarm_sent_at: string | null;
  updated_at: string;
}

const COLUMNS =
  "organization_id, monthly_limit_cents, current_month_consumed_cents, alarm_threshold_pct, enforcement_mode, enforcement_effective_at, current_period_start, last_alarm_sent_at, updated_at";

const TRANSCRIPTION_DB_ORIGINS_BY_SERVICE = [
  "installation_service",
  "openai_compatible_default",
  "openrouter_default",
  "selected_elevenlabs",
] as const;

const DEFAULTS = {


  monthly_limit_cents: 0,
  current_month_consumed_cents: 0,
  alarm_threshold_pct: DEFAULT_THRESHOLD_PCT,
};

function pctOf(consumed: number, limit: number): number {
  if (!limit || limit <= 0) return 0;
  return Math.round((consumed * 10000) / limit) / 100;
}

type AdminClient = ReturnType<typeof createAdminClient>;


function utcMonthStart(): string {
  const today = new Date();
  return new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)).toISOString();
}


async function monthlySpending(
  admin: AdminClient,
  orgId: string,
): Promise<{ cents: number | null; causa: string | null }> {
  const { data, error } = await admin.rpc("fn_monthly_ai_spend", { p_org: orgId });
  if (error) return { cents: null, causa: error.message };

  const n = Number(data ?? 0);
  if (!Number.isFinite(n)) return { cents: null, causa: `non-numeric return: ${String(data)}` };
  return { cents: n, causa: null };
}


export async function getBudgetStatus(orgId: string): Promise<BudgetStatus> {
  const admin = createAdminClient();
  // O valor EFETIVO da chave (issue #1034): lê a linha da instalação ANTES de
  // montar o snapshot, para o card não oferecer uma proteção que a tela de …
  const installation = await loadInstallationBehavior();
  const enforcementEnv = installation.orcamento_de_ia;

  const [rowResponse, spending, blockResponse, unpricedResponse] = await Promise.all([
    admin.from("ai_budgets").select(COLUMNS).eq("organization_id", orgId).maybeSingle(),
    monthlySpending(admin, orgId),
    admin
      .from("agent_inbox_items")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .eq("kind", "budget_exceeded")
      // Só o orçamento da ORG e o legado sem referência: a mesma régua do
      // retratarAvisos de app/api/v1/ai/budget/route.ts. O aviso do teto do
      // PLANO (ref_kind='plano') não é deste card nem se destrava por ele.
      .or("ref_kind.is.null,ref_kind.eq.ai_budget")
      .eq("status", "open"),


    admin
      .from("llm_calls")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .is("cost_cents", null)
      .eq("status", "ok")
      .or(
        `purpose.neq.${AUDIO_TRANSCRIPTION_POINT},selection_origin.is.null,` +
          `selection_origin.not.in.(${TRANSCRIPTION_DB_ORIGINS_BY_SERVICE.join(",")})`,
      )
      .gte("created_at", utcMonthStart()),
  ]);

  const data = rowResponse.data;
  const blockedNow = (blockResponse.count ?? 0) > 0;


  const incompleteSpending = (unpricedResponse.count ?? 0) > 0;



  if (rowResponse.error) {
    logger.warn("ai-budget: leitura do orçamento falhou — a tela mostra o default", {
      organization_id: orgId,
      causa: rowResponse.error.message,
    });
  }
  if (blockResponse.error) {
    logger.warn("ai-budget: não deu para saber se há parada aberta — a tela dirá que não", {
      organization_id: orgId,
      causa: blockResponse.error.message,
    });
  }
  if (spending.causa !== null) {
    logger.warn("ai-budget: gasto do mês veio da coluna materializada, não da régua", {
      organization_id: orgId,
      causa: spending.causa,
    });
  }
  if (unpricedResponse.error) {
    logger.warn("ai-budget: não deu para saber se há chamada sem preço conhecido no mês", {
      organization_id: orgId,
      causa: unpricedResponse.error.message,
    });
  }

  if (!data) {
    const periodStart = utcMonthStart().slice(0, 10);


    const consumedLocal = spending.cents ?? DEFAULTS.current_month_consumed_cents;
    return {
      organization_id: orgId,
      monthly_limit_cents: DEFAULTS.monthly_limit_cents,
      current_month_consumed_cents: consumedLocal,
      pct: 0,
      alarm_threshold_pct: DEFAULTS.alarm_threshold_pct,
      enforcement_mode: "off",
      enforcement_effective_at: null,
      enforcement_env: enforcementEnv,
      blocked_now: blockedNow,
      gasto_incompleto: incompleteSpending,
      current_period_start: periodStart,
      last_alarm_sent_at: null,
      updated_at: new Date().toISOString(),
    };
  }

  const monthlyLimit = Number(data.monthly_limit_cents ?? 0);
  const consumed = spending.cents ?? Number(data.current_month_consumed_cents ?? 0);

  return {
    organization_id: data.organization_id,
    monthly_limit_cents: monthlyLimit,
    current_month_consumed_cents: consumed,
    pct: pctOf(consumed, monthlyLimit),
    alarm_threshold_pct: Number(data.alarm_threshold_pct ?? DEFAULTS.alarm_threshold_pct),
    enforcement_mode: normalizeBudgetMode(data.enforcement_mode as string | null),
    enforcement_effective_at: (data.enforcement_effective_at as string | null) ?? null,
    enforcement_env: enforcementEnv,
    blocked_now: blockedNow,
    gasto_incompleto: incompleteSpending,
    current_period_start: String(data.current_period_start),
    last_alarm_sent_at: (data.last_alarm_sent_at as string | null) ?? null,
    updated_at: String(data.updated_at),
  };
}
