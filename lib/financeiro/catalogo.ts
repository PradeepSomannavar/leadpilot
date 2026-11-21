/** O CATÁLOGO FINANCEIRO — a decisão de o que cada entidade aceita. */
import { z } from "zod";

/** As três tabelas do catálogo, e o que a rota aceita em `tipo`. */
export const ENTIDADES_DO_CATALOGO = {
  contas: "financial_accounts",
  formas_de_pagamento: "payment_methods",
  planos_de_conta: "account_plans",
  // A REGRA DE COMISSÃO entra aqui, e não numa rota própria, porque é a mesma
  // coisa que as três acima:
  regras_de_comissao: "commission_rules",
  // O MOLDE do lançamento que se repete. Entra aqui pelo mesmo motivo das
  // outras: é o que o negócio define uma vez e o cron consome todo mês.
  recorrencias: "recurring_entries",
} as const;

export type EntidadeDoCatalogo = keyof typeof ENTIDADES_DO_CATALOGO;

export const TIPOS_DE_CONTA = ["cash", "bank", "other"] as const;
export const DIRECOES = ["in", "out"] as const;

const nome = z.string().trim().min(2, "The name needs at least 2 characters").max(80);

/** A conta do catálogo. */
export const contaSchema = z.object({
  name: nome,
  kind: z.enum(TIPOS_DE_CONTA).default("cash"),
  /**
   * Em centavos e assinado: uma conta pode começar negativa (cheque especial,
   * cartão com fatura aberta).
   */
  opening_balance_cents: z.coerce.number().int().default(0),
});

export const formaDePagamentoSchema = z.object({
  name: nome,
  /**
   * `nullish` e não obrigatório: dá para cadastrar a forma antes de decidir a
   * conta, e é comum — quem está montando o catálogo lista as formas que aceita …
   */
  account_id: z.string().uuid().nullish(),
});

export const planoDeContaSchema = z.object({
  name: nome,
  /**
   * Sem default, de propósito. No sistema de origem as 17 linhas eram todas
   * `debito` — inclusive "Serviços" e "Comissão", que são coisas opostas:
   */
  direction: z.enum(DIRECOES),
});

/** A regra de comissão. */
const regraDeComissaoCampos = z.object({
  name: nome,
  attendant_user_id: z.string().uuid().nullish(),
  event_type_id: z.string().uuid().nullish(),
  percent: z.number().min(0).max(100),
});
const temAlvo = (v: { attendant_user_id?: string | null; event_type_id?: string | null }) =>
  Boolean(v.attendant_user_id) || Boolean(v.event_type_id);
const SEM_ALVO = { message: "Choose at least one person or one service." };

export const regraDeComissaoSchema = regraDeComissaoCampos.refine(temAlvo, SEM_ALVO);

/** O molde recorrente. */
export const recorrenciaSchema = z.object({
  name: nome,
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

/** As entidades do catálogo cuja tabela tem coluna de MOEDA. */
const ENTIDADES_COM_MOEDA = new Set<EntidadeDoCatalogo>(["contas", "recorrencias"]);

export function temColunaDeMoeda(tipo: EntidadeDoCatalogo): boolean {
  return ENTIDADES_COM_MOEDA.has(tipo);
}

/** O que a EDIÇÃO (PATCH) aceita: cada campo opcional. */
const SCHEMA_PARCIAL_POR_ENTIDADE = {
  contas: contaSchema.partial(),
  formas_de_pagamento: formaDePagamentoSchema.partial(),
  planos_de_conta: planoDeContaSchema.partial(),
  regras_de_comissao: regraDeComissaoCampos
    .partial()
    .refine((v) => !("attendant_user_id" in v && "event_type_id" in v) || temAlvo(v), SEM_ALVO),
  recorrencias: recorrenciaSchema.partial(),
} as const;

/** Lê o corpo de uma edição e devolve SÓ as chaves que vieram nele. */
export function lerAlteracao(
  tipo: EntidadeDoCatalogo,
  corpo: Record<string, unknown>,
): { ok: true; campos: Record<string, unknown> } | { ok: false; mensagem: string } {
  const lido = SCHEMA_PARCIAL_POR_ENTIDADE[tipo].safeParse(corpo);
  if (!lido.success) return { ok: false, mensagem: lido.error.issues[0]?.message ?? "invalid body" };
  return {
    ok: true,
    campos: Object.fromEntries(Object.entries(lido.data).filter(([k]) => k in corpo)),
  };
}

/** As colunas que cada entidade devolve. */
export const COLUNAS_POR_ENTIDADE: Record<EntidadeDoCatalogo, string> = {
  contas: "id, name, kind, opening_balance_cents, currency, is_active, created_at",
  formas_de_pagamento: "id, name, account_id, is_active, created_at",
  planos_de_conta: "id, name, direction, is_active, created_at",
  regras_de_comissao:
    "id, name, attendant_user_id, event_type_id, percent, is_active, created_at",
  recorrencias:
    "id, name, account_id, account_plan_id, direction, amount_cents, currency, day_of_month, is_active, created_at",
};

/** O que a tela chama cada coisa. Nunca o nome da tabela. */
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
