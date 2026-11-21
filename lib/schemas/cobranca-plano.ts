import { z } from "zod";

import { INTERVALOS, MOEDAS, RECURSOS, RECURSOS_DO_PLANO, type RecursoDoPlano } from "@/lib/cobranca/vocabulario";

/** O plano de cobrança da instalação (`cobranca_planos`, spec da cobrança §2.2). */
const INT4_MAX = 2_147_483_647;

type ColunaDeRecurso = (typeof RECURSOS)[RecursoDoPlano]["coluna"];

/** O teto de um recurso: inteiro >= piso do CHECK, ou `null` (sem limite). */
const teto = (recurso: RecursoDoPlano) =>
  z.number().int().min(RECURSOS[recurso].minimo).max(INT4_MAX).nullable();

const TETOS = Object.fromEntries(
  RECURSOS_DO_PLANO.map((recurso) => [RECURSOS[recurso].coluna, teto(recurso)]),
) as { [C in ColunaDeRecurso]: z.ZodNullable<z.ZodNumber> };

const TETOS_OPCIONAIS = Object.fromEntries(
  RECURSOS_DO_PLANO.map((recurso) => [RECURSOS[recurso].coluna, teto(recurso).optional()]),
) as { [C in ColunaDeRecurso]: z.ZodOptional<z.ZodNullable<z.ZodNumber>> };

const campos = {
  nome: z.string().trim().min(1).max(60),
  preco_cents: z.number().int().min(500, "The minimum price is 5.00 in the plan's currency: below that the bank slip doesn't go out."),
  intervalo: z.enum(INTERVALOS),
  trial_dias: z.number().int().min(0).max(90),
  padrao_no_cadastro: z.boolean(),
  oferecido_ao_cliente: z.boolean(),
};

export const novoPlanoSchema = z.strictObject({
  nome: campos.nome,
  preco_cents: campos.preco_cents,
  moeda: z.enum(MOEDAS).optional(),
  intervalo: campos.intervalo,
  trial_dias: campos.trial_dias,
  ...TETOS_OPCIONAIS,
  padrao_no_cadastro: campos.padrao_no_cadastro.optional(),
  oferecido_ao_cliente: campos.oferecido_ao_cliente.optional(),
});

export const edicaoDoPlanoSchema = z
  .strictObject({ ...campos, ...TETOS, arquivado: z.boolean() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to change.");

/**
 * O `SELECT` do plano inteiro — string LITERAL de propósito: o supabase-js só
 * tipa as colunas devolvidas quando o argumento é um literal (um `join()` vira …
 */
export const COLUNAS_DO_PLANO =
  "id, nome, preco_cents, moeda, intervalo, trial_dias, max_assentos, max_canais, teto_ia_usd_cents, padrao_no_cadastro, oferecido_ao_cliente, arquivado_em, created_at, updated_at";
