export const SEM_TROCA = {
  troca_id: null, plano_troca_pendente_id: null, troca_valor_cents: null, troca_status: null,
  troca_pagamento_ref: null, troca_pagamento_url: null, troca_reserva_ate: null,
} as const;

export const AJUSTE_MINIMO_CENTS = 500;

export function calcularAjusteProporcional(input: {
  precoAtualCents: number;
  precoNovoCents: number;
  periodoPagoDesde: Date | null;
  proximoVencimento: Date | null;
  agora: Date;
}): number | null {
  const { precoAtualCents: priceCurrentCents, precoNovoCents: priceNewCents, periodoPagoDesde: periodPaidSince, proximoVencimento: nextDueDate, agora: now } = input;
  if (priceNewCents <= priceCurrentCents) return 0;
  if (!periodPaidSince || !nextDueDate) return null;
  const start = periodPaidSince.getTime();
  const end = nextDueDate.getTime();
  const nowMs = now.getTime();
  if (![start, end, nowMs].every(Number.isFinite) || end <= start || end <= nowMs) return 0;
  const remaining = Math.min(1, Math.max(0, (end - nowMs) / (end - start)));
  const value = Math.round((priceNewCents - priceCurrentCents) * remaining);
  return value < AJUSTE_MINIMO_CENTS ? 0 : value;
}
