import { z } from "zod";

import { INTERVALOS, MOEDAS, RECURSOS, RECURSOS_DO_PLANO, type RecursoDoPlano } from "@/lib/cobranca/vocabulario";

const INT4_MAX = 2_147_483_647;

type ColumnOfFeature = (typeof RECURSOS)[RecursoDoPlano]["coluna"];

const limit = (feature: RecursoDoPlano) =>
  z.number().int().min(RECURSOS[feature].minimo).max(INT4_MAX).nullable();

const LIMITS = Object.fromEntries(
  RECURSOS_DO_PLANO.map((featureLocal) => [RECURSOS[featureLocal].coluna, limit(featureLocal)]),
) as { [C in ColumnOfFeature]: z.ZodNullable<z.ZodNumber> };

const OPTIONAL_LIMITS = Object.fromEntries(
  RECURSOS_DO_PLANO.map((featureLocal2) => [RECURSOS[featureLocal2].coluna, limit(featureLocal2).optional()]),
) as { [C in ColumnOfFeature]: z.ZodOptional<z.ZodNullable<z.ZodNumber>> };

const fields = {
  nome: z.string().trim().min(1).max(60),
  preco_cents: z.number().int().min(500, "The minimum price is 5.00 in the plan's currency: below that the bank slip doesn't go out."),
  intervalo: z.enum(INTERVALOS),
  trial_dias: z.number().int().min(0).max(90),
  padrao_no_cadastro: z.boolean(),
  oferecido_ao_cliente: z.boolean(),
};

export const novoPlanoSchema = z.strictObject({
  nome: fields.nome,
  preco_cents: fields.preco_cents,
  moeda: z.enum(MOEDAS).optional(),
  intervalo: fields.intervalo,
  trial_dias: fields.trial_dias,
  ...OPTIONAL_LIMITS,
  padrao_no_cadastro: fields.padrao_no_cadastro.optional(),
  oferecido_ao_cliente: fields.oferecido_ao_cliente.optional(),
});

export const edicaoDoPlanoSchema = z
  .strictObject({ ...fields, ...LIMITS, arquivado: z.boolean() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to change.");

export const COLUNAS_DO_PLANO =
  "id, nome, preco_cents, moeda, intervalo, trial_dias, max_assentos, max_canais, teto_ia_usd_cents, padrao_no_cadastro, oferecido_ao_cliente, arquivado_em, created_at, updated_at";
