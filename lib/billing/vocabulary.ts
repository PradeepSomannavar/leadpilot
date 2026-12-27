
export const SUBSCRIPTION_STATES = ["trial", "ativa", "em_atraso", "cancelada"] as const;
export type SubscriptionState = (typeof SUBSCRIPTION_STATES)[number];

export const BILLING_PROVIDERS = ["stripe", "asaas"] as const;
export type BillingProvider = (typeof BILLING_PROVIDERS)[number];

export const MODES = ["teste", "producao"] as const;
export type Mode = (typeof MODES)[number];

export const INTERVALS = ["mes", "ano"] as const;
export type Interval = (typeof INTERVALS)[number];

export const CURRENCIES = ["BRL", "USD", "EUR"] as const;
export const ASAAS_CURRENCIES: readonly Currency[] = ["BRL"];
export type Currency = (typeof CURRENCIES)[number];

export const DUNNING_NOTICES = ["trial_acabando", "venceu", "suspende_em_breve", "suspensa"] as const;
export type DunningNotice = (typeof DUNNING_NOTICES)[number];

export const READ_ERRORS = [
  "invalid_provider_credential",
  "provedor_fora",
  "pagamento_de_assinatura_cancelada",
  "leitura_invalida",
] as const;
export type ReadError = (typeof READ_ERRORS)[number];

export interface ResourceDeclaration {
  readonly coluna: string;
  readonly minimo: number;
  readonly rotulo: string;
}

export const RESOURCES = {
  assentos: { coluna: "max_assentos", minimo: 1, rotulo: "People" },
  canais: { coluna: "max_canais", minimo: 1, rotulo: "Connected numbers" },
  ia_usd_cents: { coluna: "teto_ia_usd_cents", minimo: 100, rotulo: "AI" },
} as const satisfies Record<string, ResourceDeclaration>;

export type PlanResource = keyof typeof RESOURCES;

export const PLAN_RESOURCES = Object.keys(RESOURCES) as readonly PlanResource[];
