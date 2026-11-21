/** O estado do orçamento de IA, como a TELA o lê. */
import {
  LIMIAR_PADRAO_PCT,
  normalizarChaveDeOrcamento,
  normalizarModoDeOrcamento,
  type ChaveDeOrcamento,
  type ModoDeOrcamento,
} from "@/lib/agent-engine/edge/llm/orcamento";
import { PONTO_TRANSCRICAO_DE_AUDIO } from "@/lib/ai/pontos/registro";
import { ORIGENS_DA_TRANSCRICAO_POR_SERVICO } from "@/lib/messaging/media/transcription";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { carregarComportamentoDaInstalacao } from "@/lib/instalacao/comportamento-servidor";

export interface BudgetStatus {
  organization_id: string;
  /** Centavo de DÓLAR — `llm_calls.cost_cents` vem de `pricing.ts`, que calcula em USD. */
  monthly_limit_cents: number;
  /** Idem. Vem de `fn_gasto_de_ia_do_mes`, a mesma régua que o gate usa. */
  current_month_consumed_cents: number;
  pct: number;
  alarm_threshold_pct: number;
  /** O que a organização escolheu que acontece ao chegar no teto. */
  enforcement_mode: ModoDeOrcamento;
  /**
   * Quando a parada começa a valer. `null` = não está armada — nunca esteve, ou
   * foi desarmada (o PATCH zera a coluna ao sair de `bloquear`, senão a carência …
   */
  enforcement_effective_at: string | null;
  /**
   * Há chamadas de IA NESTE MÊS cujo custo o produto não sabe calcular
   * (`llm_calls.cost_cents is null` numa linha `ok` que não é de transcrição …
   */
  gasto_incompleto: boolean;
  /** O valor EFETIVO da chave de orçamento desta INSTALAÇÃO, já normalizado: */
  enforcement_env: ChaveDeOrcamento;
  /**
   * Há um `budget_exceeded` ABERTO na Central — o único produtor real de "a IA
   * está parada por gasto" (`aplicarOrcamento`, em `run-model-call.ts`).
   */
  blocked_now: boolean;
  current_period_start: string;
  last_alarm_sent_at: string | null;
  updated_at: string;
}

const COLUMNS =
  "organization_id, monthly_limit_cents, current_month_consumed_cents, alarm_threshold_pct, enforcement_mode, enforcement_effective_at, current_period_start, last_alarm_sent_at, updated_at";

const DEFAULTS = {
  // Organização sem linha em `ai_budgets` cai em "sem teto", nunca em "teto
  // zero" — 0 é ausência de limite em toda a feature (ver `decidirOrcamento`).
  monthly_limit_cents: 0,
  current_month_consumed_cents: 0,
  alarm_threshold_pct: LIMIAR_PADRAO_PCT,
};

function pctOf(consumed: number, limit: number): number {
  if (!limit || limit <= 0) return 0;
  return Math.round((consumed * 10000) / limit) / 100;
}

type AdminClient = ReturnType<typeof createAdminClient>;

/**
 * O primeiro instante do mês corrente, em UTC — a MESMA janela de
 * `fn_gasto_de_ia_do_mes` (`date_trunc('month', now())`).
 */
function inicioDoMesUtc(): string {
  const hoje = new Date();
  return new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth(), 1)).toISOString();
}

/**
 * O gasto do mês pela régua única. `cents: null` = a régua não respondeu, e
 * `causa` diz por quê — um campo e não um par booleano+string, porque dois …
 */
async function gastoDoMes(
  admin: AdminClient,
  orgId: string,
): Promise<{ cents: number | null; causa: string | null }> {
  const { data, error } = await admin.rpc("fn_gasto_de_ia_do_mes", { p_org: orgId });
  if (error) return { cents: null, causa: error.message };
  // `numeric` pode chegar como string dependendo do serializador; coagir sempre.
  const n = Number(data ?? 0);
  if (!Number.isFinite(n)) return { cents: null, causa: `non-numeric return: ${String(data)}` };
  return { cents: n, causa: null };
}

/** Snapshot completo para a tela / API. Nunca lança: degrada para o default. */
export async function getBudgetStatus(orgId: string): Promise<BudgetStatus> {
  const admin = createAdminClient();
  // O valor EFETIVO da chave (issue #1034): lê a linha da instalação ANTES de
  // montar o snapshot, para o card não oferecer uma proteção que a tela de …
  const instalacao = await carregarComportamentoDaInstalacao();
  const enforcementEnv = instalacao.orcamento_de_ia;

  const [linhaRes, gasto, bloqueioRes, semPrecoRes] = await Promise.all([
    admin.from("ai_budgets").select(COLUMNS).eq("organization_id", orgId).maybeSingle(),
    gastoDoMes(admin, orgId),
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
    // O furo de medição, medido onde ele aparece: chamada do mês sem custo
    // conhecido.
    admin
      .from("llm_calls")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .is("cost_cents", null)
      .eq("status", "ok")
      .or(
        `purpose.neq.${PONTO_TRANSCRICAO_DE_AUDIO},origem_da_escolha.is.null,` +
          `origem_da_escolha.not.in.(${ORIGENS_DA_TRANSCRICAO_POR_SERVICO.join(",")})`,
      )
      .gte("created_at", inicioDoMesUtc()),
  ]);

  const data = linhaRes.data;
  const blockedNow = (bloqueioRes.count ?? 0) > 0;
  // Degrada para "medição completa" quando a consulta falha: afirmar um furo que
  // não se mediu assusta quem está protegido de verdade. O erro é logado abaixo.
  const gastoIncompleto = (semPrecoRes.count ?? 0) > 0;

  // As três leituras degradam para o lado frouxo (sem teto, modo off, sem
  // parada) — mas NUNCA em silêncio:
  if (linhaRes.error) {
    logger.warn("ai-budget: leitura do orçamento falhou — a tela mostra o default", {
      organization_id: orgId,
      causa: linhaRes.error.message,
    });
  }
  if (bloqueioRes.error) {
    logger.warn("ai-budget: não deu para saber se há parada aberta — a tela dirá que não", {
      organization_id: orgId,
      causa: bloqueioRes.error.message,
    });
  }
  if (gasto.causa !== null) {
    logger.warn("ai-budget: gasto do mês veio da coluna materializada, não da régua", {
      organization_id: orgId,
      causa: gasto.causa,
    });
  }
  if (semPrecoRes.error) {
    logger.warn("ai-budget: não deu para saber se há chamada sem preço conhecido no mês", {
      organization_id: orgId,
      causa: semPrecoRes.error.message,
    });
  }

  if (!data) {
    const periodStart = inicioDoMesUtc().slice(0, 10);
    // Sem linha não há coluna materializada para onde cair: a régua ou responde,
    // ou o gasto conhecido é zero — que é a verdade, já que o gatilho de …
    const consumido = gasto.cents ?? DEFAULTS.current_month_consumed_cents;
    return {
      organization_id: orgId,
      monthly_limit_cents: DEFAULTS.monthly_limit_cents,
      current_month_consumed_cents: consumido,
      pct: 0,
      alarm_threshold_pct: DEFAULTS.alarm_threshold_pct,
      enforcement_mode: "off",
      enforcement_effective_at: null,
      enforcement_env: enforcementEnv,
      blocked_now: blockedNow,
      gasto_incompleto: gastoIncompleto,
      current_period_start: periodStart,
      last_alarm_sent_at: null,
      updated_at: new Date().toISOString(),
    };
  }

  const monthlyLimit = Number(data.monthly_limit_cents ?? 0);
  const consumed = gasto.cents ?? Number(data.current_month_consumed_cents ?? 0);

  return {
    organization_id: data.organization_id,
    monthly_limit_cents: monthlyLimit,
    current_month_consumed_cents: consumed,
    pct: pctOf(consumed, monthlyLimit),
    alarm_threshold_pct: Number(data.alarm_threshold_pct ?? DEFAULTS.alarm_threshold_pct),
    enforcement_mode: normalizarModoDeOrcamento(data.enforcement_mode as string | null),
    enforcement_effective_at: (data.enforcement_effective_at as string | null) ?? null,
    enforcement_env: enforcementEnv,
    blocked_now: blockedNow,
    gasto_incompleto: gastoIncompleto,
    current_period_start: String(data.current_period_start),
    last_alarm_sent_at: (data.last_alarm_sent_at as string | null) ?? null,
    updated_at: String(data.updated_at),
  };
}
