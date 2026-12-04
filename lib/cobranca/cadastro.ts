import type { SupabaseClient } from "@supabase/supabase-js";

import { moduloLigado } from "@/lib/instalacao/modulos";

export interface PlanoDoCadastro {
  id: string;
  nome: string;
  preco_cents: number;
  moeda: string;
  intervalo: string;
  trial_dias: number;
}

export interface PlanosDoCadastro {
  padraoId: string | null;
  oferecidos: PlanoDoCadastro[];
}

export async function lerPlanosDoCadastro(admin: SupabaseClient): Promise<PlanosDoCadastro | null> {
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

export function cadastroExigeEscolhaDePlano(plans: PlanosDoCadastro): boolean {
  return plans.padraoId === null && plans.oferecidos.length > 0;
}

export interface CadastroNaTela {
  oferecidos: PlanoDoCadastro[];
  padraoId: string | null;
  exigeEscolha: boolean;
}

export async function lerCadastroNaTela(admin: SupabaseClient): Promise<CadastroNaTela> {
  const nothing: CadastroNaTela = { oferecidos: [], padraoId: null, exigeEscolha: false };
  if (!(await moduloLigado(admin, "cobranca"))) return nothing;
  const readItems = await lerPlanosDoCadastro(admin);
  if (!readItems) return nothing;
  return { ...readItems, exigeEscolha: cadastroExigeEscolhaDePlano(readItems) };
}

export function planoInicialDoSeletor(offeredLocal: readonly PlanoDoCadastro[], defaultId: string | null): string | undefined {
  return offeredLocal.find((p) => p.id === defaultId)?.id ?? offeredLocal[0]?.id;
}

export function planosNaMoedaDoLink(
  offeredLocal2: readonly PlanoDoCadastro[],
  link: { moeda?: string | string[]; plano?: string | string[] },
): PlanoDoCadastro[] {
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const requested = first(link.moeda)?.trim().toUpperCase();
  const ofPlan = offeredLocal2.find((p) => p.id === first(link.plano))?.moeda;
  const currency = requested && offeredLocal2.some((p) => p.moeda === requested) ? requested : ofPlan;
  if (!currency) return [...offeredLocal2];
  return offeredLocal2.filter((p) => p.moeda === currency);
}
