import type { SupabaseClient } from "@supabase/supabase-js";

import { isModuleEnabled } from "@/lib/installation/modules";
import { mapPlanValuesFromDb } from "@/lib/billing/db-columns";

export interface SignupPlan {
  id: string;
  nome: string;
  preco_cents: number;
  moeda: string;
  intervalo: string;
  trial_dias: number;
}

export interface SignupPlans {
  padraoId: string | null;
  oferecidos: SignupPlan[];
}

export async function readSignupPlans(admin: SupabaseClient): Promise<SignupPlans | null> {
  const [offered, defaultLocal] = await Promise.all([
    admin
      .from("billing_plans")
      .select("id, nome:name, preco_cents:price_cents, moeda:currency, intervalo:billing_interval, trial_dias:trial_days")
      .is("archived_at", null)
      .eq("offered_to_customer", true)
      .order("price_cents"),
    admin
      .from("billing_plans")
      .select("id")
      .is("archived_at", null)
      .eq("default_at_signup", true)
      .maybeSingle(),
  ]);
  if (offered.error || defaultLocal.error) return null;
  return {
    padraoId: defaultLocal.data?.id ?? null,
    oferecidos: ((offered.data ?? []) as unknown as SignupPlan[]).map((p) => mapPlanValuesFromDb(p as unknown as Record<string, unknown>) as unknown as SignupPlan),
  };
}

export function signupRequiresPlanSelection(plans: SignupPlans): boolean {
  return plans.padraoId === null && plans.oferecidos.length > 0;
}

export interface SignupView {
  oferecidos: SignupPlan[];
  padraoId: string | null;
  exigeEscolha: boolean;
}

export async function readSignupView(admin: SupabaseClient): Promise<SignupView> {
  const nothing: SignupView = { oferecidos: [], padraoId: null, exigeEscolha: false };
  if (!(await isModuleEnabled(admin, "cobranca"))) return nothing;
  const readItems = await readSignupPlans(admin);
  if (!readItems) return nothing;
  return { ...readItems, exigeEscolha: signupRequiresPlanSelection(readItems) };
}

export function initialSelectorPlan(offeredLocal: readonly SignupPlan[], defaultId: string | null): string | undefined {
  return offeredLocal.find((p) => p.id === defaultId)?.id ?? offeredLocal[0]?.id;
}

export function plansInLinkCurrency(
  offeredLocal2: readonly SignupPlan[],
  link: { moeda?: string | string[]; plano?: string | string[] },
): SignupPlan[] {
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const requested = first(link.moeda)?.trim().toUpperCase();
  const ofPlan = offeredLocal2.find((p) => p.id === first(link.plano))?.moeda;
  const currency = requested && offeredLocal2.some((p) => p.moeda === requested) ? requested : ofPlan;
  if (!currency) return [...offeredLocal2];
  return offeredLocal2.filter((p) => p.moeda === currency);
}
