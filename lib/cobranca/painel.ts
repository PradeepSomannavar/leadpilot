import type { SupabaseClient } from "@supabase/supabase-js";

import { provedorDaInstalacao } from "@/lib/cobranca/configuracao";
import { sugestaoDoCadastro } from "@/lib/cobranca/documento";
import { declararPlano, limitesDaTela } from "@/lib/cobranca/planos";
import { lerUsoDaOrganizacao, type UsoDaOrganizacao } from "@/lib/cobranca/uso";
import type { EstadoDaAssinatura, Modo, ProvedorDeCobranca } from "@/lib/cobranca/vocabulario";

export interface AssinaturaDoPainel {
  estado: EstadoDaAssinatura;
  trial_ate: string | null;
  prazo_extra_ate: string | null;
  proximo_vencimento: string | null;
  vencida_desde: string | null;
  cancela_no_fim: boolean;
  modo: Modo | null;
  provedor: string | null;
  link_de_pagamento: string | null;
  assinaturas_vivas: number;
  plano_agendado: { id: string; nome: string } | null;
  periodo_pago_desde: string | null;
  troca_pagamento_url: string | null;
  troca_status: string | null;
  pagamento_inicial_pendente: boolean;
}

export interface PlanoParaTroca {
  id: string;
  nome: string;
  preco_cents: number;
  moeda: string;
  intervalo: string;
  max_assentos: number | null;
  max_canais: number | null;
  teto_ia_usd_cents: number | null;
}

export interface DadosDoPainel {
  assinatura: AssinaturaDoPainel | null;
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
  uso: UsoDaOrganizacao;
  gastoIaUsdCents: number;
  planosParaTroca: PlanoParaTroca[];
  fuso: string | null;
  checkout: { provedor: ProvedorDeCobranca | null; documentoDoCadastro: string | null };
}

interface PlanRead extends PlanoParaTroca {
  max_assentos: number | null;
  max_canais: number | null;
  teto_ia_usd_cents: number | null;
  arquivado_em: string | null;
  oferecido_ao_cliente: boolean;
}

export async function lerPainelDaAssinatura(db: SupabaseClient, orgId: string): Promise<DadosDoPainel> {
  const { data: a, error } = await db
    .from("cobranca_assinaturas")
    .select(
      "plano_id, plano_agendado_id, estado, trial_ate, prazo_extra_ate, proximo_vencimento, vencida_desde, cancela_no_fim, modo, provedor, link_de_pagamento, assinaturas_vivas, periodo_pago_desde, troca_pagamento_url, troca_status, pagamento_inicial_pendente",
    )
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) throw new Error(`subscription dashboard: read failed (${error.code})`);

  const [plans, usage, spend, org, ofInstallation] = await Promise.all([
    db
      .from("cobranca_planos")
      .select("id, nome, preco_cents, moeda, intervalo, max_assentos, max_canais, teto_ia_usd_cents, arquivado_em, oferecido_ao_cliente"),
    lerUsoDaOrganizacao(db, orgId),
    db.rpc("fn_gasto_de_ia_do_mes", { p_org: orgId }),
    db.from("organizations").select("timezone, cnpj").eq("id", orgId).maybeSingle(),
    provedorDaInstalacao(),
  ]);
  if (plans.error || !usage || spend.error || org.error) throw new Error("subscription dashboard: read failed");

  const allLocal = (plans.data ?? []) as PlanRead[];
  const plan = a ? (allLocal.find((p) => p.id === a.plano_id) ?? null) : null;
  const scheduled = a?.plano_agendado_id ? (allLocal.find((p) => p.id === a.plano_agendado_id) ?? null) : null;
  return {
    assinatura: a
      ? {
          estado: a.estado as EstadoDaAssinatura,
          trial_ate: a.trial_ate,
          prazo_extra_ate: a.prazo_extra_ate,
          proximo_vencimento: a.proximo_vencimento,
          vencida_desde: a.vencida_desde,
          cancela_no_fim: a.cancela_no_fim,
          modo: a.modo as Modo | null,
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
          ...limitesDaTela(declararPlano(plan)),
        }
      : null,
    uso: usage,
    gastoIaUsdCents: Number(spend.data ?? 0),
    fuso: (org.data as { timezone: string | null } | null)?.timezone ?? null,
    checkout: {
      provedor: (a?.provedor as ProvedorDeCobranca | null | undefined) ?? ofInstallation,
      documentoDoCadastro: sugestaoDoCadastro((org.data as { cnpj: string | null } | null)?.cnpj ?? null),
    },
    planosParaTroca: plan
      ? allLocal
          .filter((p) => p.arquivado_em === null && p.oferecido_ao_cliente && p.intervalo === plan.intervalo && p.moeda === plan.moeda && p.id !== plan.id)
          .map((p) => ({ id: p.id, nome: p.nome, preco_cents: p.preco_cents, moeda: p.moeda, intervalo: p.intervalo,
            ...limitesDaTela(declararPlano(p)) }))
      : [],
  };
}
