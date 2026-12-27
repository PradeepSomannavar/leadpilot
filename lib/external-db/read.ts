
import type pg from "pg";

import { query } from "./connection";
import {
  InvalidReadError,
  DEFAULT_LIMIT,
  POSTGRES_SYNTAX,
  buildQueryWith,
  serializeRow,
  type BuiltQuery,
} from "./montagem";
import type { ReadRequest } from "./types";

export { InvalidReadError, DEFAULT_LIMIT };
export type { BuiltQuery };


export function quoteIdentifier(nome: string): string {
  return POSTGRES_SYNTAX.quotar(nome);
}

export function buildQuery(
  pedido: ReadRequest,
  allowed: ReadonlySet<string>,
  options: { limiteMax?: number } = {},
): BuiltQuery {
  return buildQueryWith(POSTGRES_SYNTAX, pedido, allowed, options);
}

export interface ReadResult {
  colunas: string[];
  linhas: Record<string, unknown>[];
  limite: number;
  offset: number;
}

export async function readTable(
  pool: pg.Pool,
  pedido: ReadRequest,
  allowedLocal: ReadonlySet<string>,
  optionsLocal: { limiteMax?: number } = {},
): Promise<ReadResult> {
  const { text, values, limite: limit, offset } = buildQuery(pedido, allowedLocal, optionsLocal);
  const resultado = await query<Record<string, unknown>>(pool, text, values);
  return {
    colunas: resultado.fields.map((f) => f.name),
    linhas: resultado.rows.map((l) => serializeRow(l, "\\x")),
    limite: limit,
    offset,
  };
}
