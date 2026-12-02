
import { z } from "zod";


export const ENTIDADES_DO_CATALOGO = {
  contas: "financial_accounts",
  formas_de_pagamento: "payment_methods",
  planos_de_conta: "account_plans",


  regras_de_comissao: "commission_rules",


  recorrencias: "recurring_entries",
} as const;

export type EntidadeDoCatalogo = keyof typeof ENTIDADES_DO_CATALOGO;

export const TIPOS_DE_CONTA = ["cash", "bank", "other"] as const;
export const DIRECOES = ["in", "out"] as const;

const nameLocal = z.string().trim().min(2, "The name needs at least 2 characters").max(80);


export const contaSchema = z.object({
  name: nameLocal,
  kind: z.enum(TIPOS_DE_CONTA).default("cash"),

  opening_balance_cents: z.coerce.number().int().default(0),
});

export const formaDePagamentoSchema = z.object({
  name: nameLocal,

  account_id: z.string().uuid().nullish(),
});

export const planoDeContaSchema = z.object({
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

export const regraDeComissaoSchema = ruleOfCommissionFields.refine(hasTarget, WITHOUT_TARGET);


export const recorrenciaSchema = z.object({
  name: nameLocal,
  account_id: z.string().uuid(),
  account_plan_id: z.string().uuid().nullish(),
  direction: z.enum(DIRECOES),
  amount_cents: z.number().int().min(1).max(1_000_000_000),
  day_of_month: z.number().int().min(1).max(31),
});

export const SCHEMA_POR_ENTIDADE = {
  contas: contaSchema,
  formas_de_pagamento: formaDePagamentoSchema,
  planos_de_conta: planoDeContaSchema,
  regras_de_comissao: regraDeComissaoSchema,
  recorrencias: recorrenciaSchema,
} as const;


const ENTITIES_WITH_CURRENCY = new Set<EntidadeDoCatalogo>(["contas", "recorrencias"]);

export function temColunaDeMoeda(type: EntidadeDoCatalogo): boolean {
  return ENTITIES_WITH_CURRENCY.has(type);
}


const SCHEMA_PARTIAL_BY_ENTITY = {
  contas: contaSchema.partial(),
  formas_de_pagamento: formaDePagamentoSchema.partial(),
  planos_de_conta: planoDeContaSchema.partial(),
  regras_de_comissao: ruleOfCommissionFields
    .partial()
    .refine((v) => !("attendant_user_id" in v && "event_type_id" in v) || hasTarget(v), WITHOUT_TARGET),
  recorrencias: recorrenciaSchema.partial(),
} as const;


export function lerAlteracao(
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


export const COLUNAS_POR_ENTIDADE: Record<EntidadeDoCatalogo, string> = {
  contas: "id, name, kind, opening_balance_cents, currency, is_active, created_at",
  formas_de_pagamento: "id, name, account_id, is_active, created_at",
  planos_de_conta: "id, name, direction, is_active, created_at",
  regras_de_comissao:
    "id, name, attendant_user_id, event_type_id, percent, is_active, created_at",
  recorrencias:
    "id, name, account_id, account_plan_id, direction, amount_cents, currency, day_of_month, is_active, created_at",
};


export const ROTULO_DA_ENTIDADE: Record<EntidadeDoCatalogo, string> = {
  contas: "Account",
  formas_de_pagamento: "Payment method",
  planos_de_conta: "Chart of accounts",
  regras_de_comissao: "Commission rule",
  recorrencias: "Recurring entry",
};

export function ehEntidadeDoCatalogo(v: string): v is EntidadeDoCatalogo {
  return Object.prototype.hasOwnProperty.call(ENTIDADES_DO_CATALOGO, v);
}
