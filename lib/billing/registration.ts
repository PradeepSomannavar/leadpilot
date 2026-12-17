import type { SupabaseClient } from "@supabase/supabase-js";

import { isModuleEnabled } from "@/lib/installation/modules";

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
      .from("cobranca_planos")
      .select("id, nome, preco_cents, moeda, intervalo, trial_dias")
      .is("arquivado_em", null)
      .eq("oferecido_ao_cliente", true)
      .order("preco_cents"),
    admin
      .from("cobranca_planos")
      .select("id")
      .is("arquivado_em", null)
      .eq("padrao_no_cadastro", true)
      .maybeSingle(),
  ]);
  if (offered.error || defaultLocal.error) return null;
  return {
    padraoId: defaultLocal.data?.id ?? null,
    oferecidos: offered.data ?? [],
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
