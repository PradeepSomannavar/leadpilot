
import { z } from "zod";


export const ENTIDADES_DO_CATALOGO = {
  contas: "financial_accounts",
  formas_de_pagamento: "payment_methods",
  planos_de_conta: "account_plans",


  regras_de_comissao: "commission_rules",


  recorrencias: "recurring_entries",
} as const;

export type EntidadeDoCatalogo = keyof typeof ENTIDADES_DO_CATALOGO;

export const ACCOUNT_TYPES = ["cash", "bank", "other"] as const;
export const DIRECOES = ["in", "out"] as const;

const nameLocal = z.string().trim().min(2, "The name needs at least 2 characters").max(80);


export const accountSchema = z.object({
  name: nameLocal,
  kind: z.enum(ACCOUNT_TYPES).default("cash"),

  opening_balance_cents: z.coerce.number().int().default(0),
});

export const paymentMethodSchema = z.object({
  name: nameLocal,

  account_id: z.string().uuid().nullish(),
});

export const chartOfAccountsSchema = z.object({
  name: nameLocal,

  direction: z.enum(DIRECOES),
});


const ruleOfCommissionFields = z.object({
  name: nameLocal,
  attendant_user_id: z.string().uuid().nullish(),
  event_type_id: z.string().uuid().nullish(),
  percent: z.number().min(0).max(100),
});
const hasTarget = (v: { attendant_user_id?: string | null; event_type_id?: string | null }) =>
  Boolean(v.attendant_user_id) || Boolean(v.event_type_id);
const WITHOUT_TARGET = { message: "Choose at least one person or one service." };

export const commissionRuleSchema = ruleOfCommissionFields.refine(hasTarget, WITHOUT_TARGET);


export const recurrenceSchema = z.object({
  name: nameLocal,
  account_id: z.string().uuid(),
  account_plan_id: z.string().uuid().nullish(),
  direction: z.enum(DIRECOES),
  amount_cents: z.number().int().min(1).max(1_000_000_000),
  day_of_month: z.number().int().min(1).max(31),
});

export const SCHEMA_BY_ENTITY = {
  contas: accountSchema,
  formas_de_pagamento: paymentMethodSchema,
  planos_de_conta: chartOfAccountsSchema,
  regras_de_comissao: commissionRuleSchema,
  recorrencias: recurrenceSchema,
} as const;


const ENTITIES_WITH_CURRENCY = new Set<EntidadeDoCatalogo>(["contas", "recorrencias"]);

export function hasCurrencyColumn(type: EntidadeDoCatalogo): boolean {
  return ENTITIES_WITH_CURRENCY.has(type);
}


const SCHEMA_PARTIAL_BY_ENTITY = {
  contas: accountSchema.partial(),
  formas_de_pagamento: paymentMethodSchema.partial(),
  planos_de_conta: chartOfAccountsSchema.partial(),
  regras_de_comissao: ruleOfCommissionFields
    .partial()
    .refine((v) => !("attendant_user_id" in v && "event_type_id" in v) || hasTarget(v), WITHOUT_TARGET),
  recorrencias: recurrenceSchema.partial(),
} as const;


export function readChange(
  typeLocal: EntidadeDoCatalogo,
  corpo: Record<string, unknown>,
): { ok: true; campos: Record<string, unknown> } | { ok: false; mensagem: string } {
  const lido = SCHEMA_PARTIAL_BY_ENTITY[typeLocal].safeParse(corpo);
  if (!lido.success) return { ok: false, mensagem: lido.error.issues[0]?.message ?? "invalid body" };
  return {
    ok: true,
    campos: Object.fromEntries(Object.entries(lido.data).filter(([k]) => k in corpo)),
  };
}


export const COLUMNS_BY_ENTITY: Record<EntidadeDoCatalogo, string> = {
  contas: "id, name, kind, opening_balance_cents, currency, is_active, created_at",
  formas_de_pagamento: "id, name, account_id, is_active, created_at",
  planos_de_conta: "id, name, direction, is_active, created_at",
  regras_de_comissao:
    "id, name, attendant_user_id, event_type_id, percent, is_active, created_at",
  recorrencias:
    "id, name, account_id, account_plan_id, direction, amount_cents, currency, day_of_month, is_active, created_at",
};


export const ENTITY_LABEL: Record<EntidadeDoCatalogo, string> = {
  contas: "Account",
  formas_de_pagamento: "Payment method",
  planos_de_conta: "Chart of accounts",
  regras_de_comissao: "Commission rule",
  recorrencias: "Recurring entry",
};

export function ehEntidadeDoCatalogo(v: string): v is EntidadeDoCatalogo {
  return Object.prototype.hasOwnProperty.call(ENTIDADES_DO_CATALOGO, v);
}
