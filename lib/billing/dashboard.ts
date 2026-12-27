import type { SupabaseClient } from "@supabase/supabase-js";

import { installationProvider } from "@/lib/billing/settings";
import { mapPlanValuesFromDb, mapSubValuesFromDb } from "@/lib/billing/db-columns";
import { signupSuggestion } from "@/lib/billing/document";
import { declarePlan, viewLimits } from "@/lib/billing/plans";
import { readOrganizationUsage, type OrganizationUsage } from "@/lib/billing/usage";
import type { SubscriptionState, Mode, BillingProvider } from "@/lib/billing/vocabulary";

export interface DashboardSubscription {
  estado: SubscriptionState;
  trial_ate: string | null;
  prazo_extra_ate: string | null;
  proximo_vencimento: string | null;
  vencida_desde: string | null;
  cancela_no_fim: boolean;
  modo: Mode | null;
  provedor: string | null;
  link_de_pagamento: string | null;
  assinaturas_vivas: number;
  plano_agendado: { id: string; nome: string } | null;
  periodo_pago_desde: string | null;
  troca_pagamento_url: string | null;
  troca_status: string | null;
  pagamento_inicial_pendente: boolean;
}

export interface SwitchPlanOption {
  id: string;
  nome: string;
  preco_cents: number;
  moeda: string;
  intervalo: string;
  max_assentos: number | null;
  max_canais: number | null;
  teto_ia_usd_cents: number | null;
}

export interface DashboardData {
  assinatura: DashboardSubscription | null;
  plano: {
    id: string;
    nome: string;
    preco_cents: number;
    moeda: string;
    intervalo: string;
    max_assentos: number | null;
    max_canais: number | null;
    teto_ia_usd_cents: number | null;
  } | null;
  uso: OrganizationUsage;
  gastoIaUsdCents: number;
  planosParaTroca: SwitchPlanOption[];
  fuso: string | null;
  checkout: { provedor: BillingProvider | null; documentoDoCadastro: string | null };
}

interface PlanRead extends SwitchPlanOption {
  max_assentos: number | null;
  max_canais: number | null;
  teto_ia_usd_cents: number | null;
  arquivado_em: string | null;
  oferecido_ao_cliente: boolean;
}

export async function readSubscriptionDashboard(db: SupabaseClient, orgId: string): Promise<DashboardData> {
  const { data: aRaw, error } = await db
    .from("billing_subscriptions")
    .select(
      "plano_id:plan_id, plano_agendado_id:scheduled_plan_id, estado:status, trial_ate:trial_ends_at, prazo_extra_ate:grace_until, proximo_vencimento:next_due_at, vencida_desde:past_due_since, cancela_no_fim:cancel_at_period_end, modo:mode, provedor:provider, link_de_pagamento:payment_link, assinaturas_vivas:live_subscription_count, periodo_pago_desde:paid_period_started_at, troca_pagamento_url:change_payment_url, troca_status:change_status, pagamento_inicial_pendente:initial_payment_pending",
    )
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) throw new Error(`subscription dashboard: read failed (${error.code})`);
  const a = aRaw ? mapSubValuesFromDb(aRaw) : null;

  const [plans, usage, spend, org, ofInstallation] = await Promise.all([
    db
      .from("billing_plans")
      .select("id, nome:name, preco_cents:price_cents, moeda:currency, intervalo:billing_interval, max_assentos:max_seats, max_canais:max_channels, teto_ia_usd_cents:ai_cap_usd_cents, arquivado_em:archived_at, oferecido_ao_cliente:offered_to_customer"),
    readOrganizationUsage(db, orgId),
    db.rpc("fn_monthly_ai_spend", { p_org: orgId }),
    db.from("organizations").select("timezone, cnpj").eq("id", orgId).maybeSingle(),
    installationProvider(),
  ]);
  if (plans.error || !usage || spend.error || org.error) throw new Error("subscription dashboard: read failed");

  const allLocal = ((plans.data ?? []) as unknown as PlanRead[]).map((p) => mapPlanValuesFromDb(p as unknown as Record<string, unknown>) as unknown as PlanRead);
  const plan = a ? (allLocal.find((p) => p.id === a.plano_id) ?? null) : null;
  const scheduled = a?.plano_agendado_id ? (allLocal.find((p) => p.id === a.plano_agendado_id) ?? null) : null;
  return {
    assinatura: a
      ? {
          estado: a.estado as SubscriptionState,
          trial_ate: a.trial_ate,
          prazo_extra_ate: a.prazo_extra_ate,
          proximo_vencimento: a.proximo_vencimento,
          vencida_desde: a.vencida_desde,
          cancela_no_fim: a.cancela_no_fim,
          modo: a.modo as Mode | null,
          provedor: a.provedor,
          link_de_pagamento: a.link_de_pagamento,
          assinaturas_vivas: a.assinaturas_vivas,
          plano_agendado: scheduled ? { id: scheduled.id, nome: scheduled.nome } : null,
          periodo_pago_desde: a.periodo_pago_desde,
          troca_pagamento_url: a.troca_pagamento_url,
          troca_status: a.troca_status,
          pagamento_inicial_pendente: a.pagamento_inicial_pendente,
        }
      : null,
    plano: plan
      ? {
          id: plan.id, nome: plan.nome, preco_cents: plan.preco_cents, moeda: plan.moeda, intervalo: plan.intervalo,
          ...viewLimits(declarePlan(plan)),
        }
      : null,
    uso: usage,
    gastoIaUsdCents: Number(spend.data ?? 0),
    fuso: (org.data as { timezone: string | null } | null)?.timezone ?? null,
    checkout: {
      provedor: (a?.provedor as BillingProvider | null | undefined) ?? ofInstallation,
      documentoDoCadastro: signupSuggestion((org.data as { cnpj: string | null } | null)?.cnpj ?? null),
    },
    planosParaTroca: plan
      ? allLocal
          .filter((p) => p.arquivado_em === null && p.oferecido_ao_cliente && p.intervalo === plan.intervalo && p.moeda === plan.moeda && p.id !== plan.id)
          .map((p) => ({ id: p.id, nome: p.nome, preco_cents: p.preco_cents, moeda: p.moeda, intervalo: p.intervalo,
            ...viewLimits(declarePlan(p)) }))
      : [],
  };
}
