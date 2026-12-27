/**
 * Temporary Phase-1 mapping between English DB columns/enums (`billing_plans`,
 * `billing_subscriptions`) and the still-Portuguese TS contracts in `lib/billing/`.
 * Removed in Phase 2 when billing TS/API contracts move to English.
 */

export const BILLING_PLAN_SELECT_AS_PT =
  "id, nome:name, preco_cents:price_cents, moeda:currency, intervalo:billing_interval, trial_dias:trial_days, max_assentos:max_seats, max_canais:max_channels, teto_ia_usd_cents:ai_cap_usd_cents, padrao_no_cadastro:default_at_signup, oferecido_ao_cliente:offered_to_customer, arquivado_em:archived_at, created_at, updated_at";

export const SUB_STATUS_TO_DB: Record<string, string> = {
  trial: "trial",
  ativa: "active",
  em_atraso: "past_due",
  cancelada: "cancelled",
};

export const SUB_STATUS_FROM_DB: Record<string, string> = {
  trial: "trial",
  active: "ativa",
  past_due: "em_atraso",
  cancelled: "cancelada",
};

export const MODE_FROM_DB: Record<string, string> = {
  test: "teste",
  production: "producao",
};

export const MODE_TO_DB: Record<string, string> = {
  teste: "test",
  producao: "production",
};

export const INTERVAL_FROM_DB: Record<string, string> = {
  month: "mes",
  year: "ano",
};

export const INTERVAL_TO_DB: Record<string, string> = {
  mes: "month",
  ano: "year",
};

export const SWITCH_STATUS_TO_DB: Record<string, string> = {
  criando: "creating",
  aguardando_pagamento: "awaiting_payment",
  pago: "paid",
};

export const SWITCH_STATUS_FROM_DB: Record<string, string> = {
  creating: "criando",
  awaiting_payment: "aguardando_pagamento",
  paid: "pago",
};

export const NOTICE_TO_DB: Record<string, string> = {
  trial_acabando: "trial_ending",
  venceu: "past_due",
  suspende_em_breve: "suspending_soon",
  suspensa: "suspended",
};

export const NOTICE_FROM_DB: Record<string, string> = {
  trial_ending: "trial_acabando",
  past_due: "venceu",
  suspending_soon: "suspende_em_breve",
  suspended: "suspensa",
};

export const READ_ERROR_TO_DB: Record<string, string> = {
  credencial_invalida: "invalid_credential",
  provedor_fora: "provider_unavailable",
  pagamento_de_assinatura_cancelada: "cancelled_subscription_payment",
  leitura_invalida: "invalid_read",
};

export const READ_ERROR_FROM_DB: Record<string, string> = {
  invalid_credential: "invalid_provider_credential",
  provider_unavailable: "provedor_fora",
  cancelled_subscription_payment: "pagamento_de_assinatura_cancelada",
  invalid_read: "leitura_invalida",
};

export const NO_PLAN_SWITCH_DB = {
  change_id: null,
  pending_change_plan_id: null,
  change_amount_cents: null,
  change_status: null,
  change_payment_ref: null,
  change_payment_url: null,
  change_reserved_until: null,
} as const;

export function mapSubValuesFromDb<T extends Record<string, unknown>>(row: T): T {
  const out: Record<string, unknown> = { ...row };
  if (typeof out.estado === "string") out.estado = SUB_STATUS_FROM_DB[out.estado] ?? out.estado;
  if (typeof out.modo === "string") out.modo = MODE_FROM_DB[out.modo] ?? out.modo;
  if (typeof out.troca_status === "string") out.troca_status = SWITCH_STATUS_FROM_DB[out.troca_status] ?? out.troca_status;
  if (typeof out.ultimo_aviso === "string") out.ultimo_aviso = NOTICE_FROM_DB[out.ultimo_aviso] ?? out.ultimo_aviso;
  if (typeof out.ultimo_erro === "string") out.ultimo_erro = READ_ERROR_FROM_DB[out.ultimo_erro] ?? out.ultimo_erro;
  return out as T;
}

export function mapPlanValuesFromDb<T extends Record<string, unknown>>(row: T): T {
  const out: Record<string, unknown> = { ...row };
  if (typeof out.intervalo === "string") out.intervalo = INTERVAL_FROM_DB[out.intervalo] ?? out.intervalo;
  return out as T;
}
