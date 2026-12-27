import type { SupabaseClient } from "@supabase/supabase-js";

import type { DunningAction } from "@/lib/billing/dunning";
import { translate } from "@/lib/i18n/dicionario";
import { normalizeLanguage, type Idioma } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";
import { isOperating } from "@/lib/organization/operante";

import { applyDunning, synchronize, type BillingDependencies } from "./sync";

export interface RoundSummary {
  relidas: number;
  falhas: number;
  avisos: number;
  suspensas: number;
  reativadas: number;
  canceladas: number;
  avisosDeIa: number;
}

export const RECONCILIATION_LIMIT = 50;
const THRESHOLD_OF_NOTICE_OF_AI = 0.8;
const PAGE_SIZE = 1000;
const BATCH_OF_COMPANIES = 200;

interface Reconcilable {
  organization_id: string;
  relida_em: string | null;
  precisa_reler: boolean;
}

const instant = (v: string | null) => (v === null ? Number.MIN_SAFE_INTEGER : Date.parse(v));

export async function billingRound(admin: SupabaseClient, deps: BillingDependencies = {}): Promise<RoundSummary> {
  const summary: RoundSummary = { relidas: 0, falhas: 0, avisos: 0, suspensas: 0, reativadas: 0, canceladas: 0, avisosDeIa: 0 };
  const count = (action: DunningAction["tipo"]) => {
    if (action === "avisar") summary.avisos += 1;
    else if (action === "suspender") summary.suspensas += 1;
    else if (action === "reativar") summary.reativadas += 1;
    else if (action === "cancelar_no_provedor") summary.canceladas += 1;
  };
  const failed = (org: string, e: unknown) => {
    summary.falhas += 1;
    logger.error("cobranca.rodada_falhou", { organization_id: org, erro: e instanceof Error ? e.message : "desconhecido" });
  };

  const { data: set, error } = await admin
    .rpc("fn_billing_reconcilable_subscriptions")
    .eq("precisa_reler", true)
    .order("relida_em", { ascending: true, nullsFirst: true })
    .limit(RECONCILIATION_LIMIT);
  if (error) throw new Error(`cobranca: unreadable reconcilable items (${error.code ?? "sem_codigo"})`);
  const queue = ((set ?? []) as Reconcilable[])
    .filter((l) => l.precisa_reler)
    .sort((a, b) => instant(a.relida_em) - instant(b.relida_em))
    .slice(0, RECONCILIATION_LIMIT);

  const alreadySeenItems = new Set<string>();
  for (const { organization_id: org } of queue) {
    alreadySeenItems.add(org);
    try {
      const r = await synchronize(admin, org, deps);
      if (r.tipo === "falhou") summary.falhas += 1;
      if (r.tipo === "sem_provedor") count(r.acao);
      if (r.tipo === "aplicada") {
        summary.relidas += 1;
        count(r.acao);
      }
    } catch (e) {
      failed(org, e);
    }
  }

  const all: Array<{ organization_id: string }> = [];
  let start = 0;
  for (let page = 0; page < 100; page++) {
    const { data: batch, error: errorOfBatch } = await admin
      .from("billing_subscriptions")
      .select("organization_id")
      .not("organization_id", "is", null)
      .order("organization_id", { ascending: true })
      .range(start, start + PAGE_SIZE - 1);
    if (errorOfBatch) throw new Error(`cobranca: unreadable subscriptions (${errorOfBatch.code ?? "sem_codigo"})`);
    const rowsOfBatch = (batch ?? []) as Array<{ organization_id: string }>;
    if (rowsOfBatch.length === 0) break;
    all.push(...rowsOfBatch);
    start += rowsOfBatch.length;
    if (rowsOfBatch.length < PAGE_SIZE) break;
  }
  for (const { organization_id: org } of all) {
    if (alreadySeenItems.has(org)) continue;
    try {
      count(await applyDunning(admin, org, deps));
    } catch (e) {
      failed(org, e);
    }
  }

  summary.avisosDeIa = await notifyLimitOfAi(admin);
  return summary;
}

async function notifyLimitOfAi(admin: SupabaseClient): Promise<number> {
  const { data: plans, error } = await admin
    .from("billing_plans")
    .select("id, teto_ia_usd_cents:ai_cap_usd_cents")
    .not("ai_cap_usd_cents", "is", null);
  if (error) throw new Error(`cobranca: unreadable plans (${error.code ?? "sem_codigo"})`);
  const limitOfPlan = new Map(((plans ?? []) as Array<{ id: string; teto_ia_usd_cents: number }>).map((p) => [p.id, p.teto_ia_usd_cents]));
  if (limitOfPlan.size === 0) return 0;

  const withLimit: Array<{ organization_id: string; plano_id: string }> = [];
  let startLimit = 0;
  for (let pageLocal = 0; pageLocal < 100; pageLocal++) {
    const { data: batchLocal, error: errorOfBatchLocal } = await admin
      .from("billing_subscriptions")
      .select("organization_id, plano_id:plan_id")
      .in("plan_id", [...limitOfPlan.keys()])
      .order("organization_id", { ascending: true })
      .range(startLimit, startLimit + PAGE_SIZE - 1);
    if (errorOfBatchLocal) throw new Error(`cobranca: unreadable capped subscriptions (${errorOfBatchLocal.code ?? "sem_codigo"})`);
    const rowsOfBatchLocal = (batchLocal ?? []) as Array<{ organization_id: string; plano_id: string }>;
    if (rowsOfBatchLocal.length === 0) break;
    withLimit.push(...rowsOfBatchLocal);
    startLimit += rowsOfBatchLocal.length;
    if (rowsOfBatchLocal.length < PAGE_SIZE) break;
  }
  if (withLimit.length === 0) return 0;

  const ids = withLimit.map((l) => l.organization_id);
  const orgs: Array<{ id: string; status: string; locale: string | null }> = [];
  for (let i = 0; i < ids.length; i += BATCH_OF_COMPANIES) {
    const { data: batchLocal2, error: errorOfOrgs } = await admin
      .from("organizations")
      .select("id, status, locale")
      .in("id", ids.slice(i, i + BATCH_OF_COMPANIES));
    if (errorOfOrgs) throw new Error(`cobranca: unreadable companies (${errorOfOrgs.code ?? "sem_codigo"})`);
    orgs.push(...((batchLocal2 ?? []) as typeof orgs));
  }
  const languageOf = new Map<string, Idioma>(
    orgs
      .filter((o) => isOperating(o.status))
      .map((o) => [o.id, normalizeLanguage(o.locale)]),
  );

  let notices = 0;
  for (const { organization_id: org, plano_id: plan } of withLimit) {
    const language = languageOf.get(org);
    const limitLocal = limitOfPlan.get(plan);
    if (language === undefined || limitLocal === undefined) continue;
    const { data: spendRead, error: errorOfSpend } = await admin.rpc("fn_monthly_ai_spend", { p_org: org });
    if (errorOfSpend) {
      logger.warn("cobranca.gasto_de_ia_ilegivel", { organization_id: org, codigo: errorOfSpend.code ?? null });
      continue;
    }
    const spend = Number(spendRead ?? 0);
    if (spend < limitLocal * THRESHOLD_OF_NOTICE_OF_AI || spend >= limitLocal) continue;
    const t = (s: string) => translate(s, language);
    const usd = (cents: number) => (cents / 100).toFixed(2);
    const { data: gained, error: errorOfNotice } = await admin.rpc("fn_billing_notify_ai_cap", {
      p_org: org,
      p_titulo: t("The plan's AI usage reached 80%"),
      p_corpo: t(
        "This month the company has already used US$ {gasto} of the US$ {teto} included in the plan. When it reaches the limit, conversations go to the team. To increase it, change plans in Plan and billing.",
      )
        .replace("{gasto}", usd(spend))
        .replace("{teto}", usd(limitLocal)),
    });
    if (errorOfNotice) {
      logger.warn("cobranca.aviso_de_ia_nao_registrado", { organization_id: org, codigo: errorOfNotice.code ?? null });
      continue;
    }
    if (gained === true) notices += 1;
  }
  return notices;
}
