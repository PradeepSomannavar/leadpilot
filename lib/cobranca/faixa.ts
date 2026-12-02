const DAY_MS = 86_400_000;
const DAYS_OF_BANNER = 7;

export function diasDeTesteRestantes(
  subscription: { estado: string; trial_ate: string | null } | null,
  now: Date,
): number | null {
  if (!subscription || subscription.estado !== "trial" || !subscription.trial_ate) return null;
  const remaining = Date.parse(subscription.trial_ate) - now.getTime();
  if (remaining <= 0) return null;
  const days = Math.ceil(remaining / DAY_MS);
  return days <= DAYS_OF_BANNER ? days : null;
}

export function fraseDaFaixa(daysLocal: number): string {
  return daysLocal === 1 ? "Your free trial ends in the next 24 hours." : "Your free trial ends in {n} days.";
}

export type FaixaDaCobranca =
  | { tipo: "teste"; dias: number }
  | { tipo: "teste_acabou"; desde: string | null }
  | { tipo: "atraso"; desde: string | null; link: string | null }
  | { tipo: "avise_o_admin" }
  | { tipo: "cancelamento"; ate: string }
  | { tipo: "cancelada" }
  | null;

export function faixaDaCobranca(
  a: {
    estado: string;
    trial_ate: string | null;
    vencida_desde: string | null;
    cancela_no_fim: boolean;
    proximo_vencimento: string | null;
    link_de_pagamento: string | null;
    provedor: string | null;
  } | null,
  nowLocal: Date,
  administers = true,
): FaixaDaCobranca {
  if (!a) return null;
  if (!administers) return a.estado === "em_atraso" ? { tipo: "avise_o_admin" } : null;
  if (a.estado === "em_atraso") {
    return a.provedor === null
      ? { tipo: "teste_acabou", desde: a.vencida_desde }
      : { tipo: "atraso", desde: a.vencida_desde, link: a.link_de_pagamento };
  }
  const periodInProgress = a.proximo_vencimento !== null && Date.parse(a.proximo_vencimento) > nowLocal.getTime();
  if (a.estado === "cancelada") return periodInProgress && a.proximo_vencimento ? { tipo: "cancelamento", ate: a.proximo_vencimento } : { tipo: "cancelada" };
  if (a.cancela_no_fim && periodInProgress && a.proximo_vencimento) return { tipo: "cancelamento", ate: a.proximo_vencimento };
  const daysLocal2 = diasDeTesteRestantes(a, nowLocal);
  return daysLocal2 === null ? null : { tipo: "teste", dias: daysLocal2 };
}
