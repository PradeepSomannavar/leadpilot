/**
 * Leitura paginada do MySQL. A montagem do SELECT e o vocabulário de filtros são
 * os de `lib/external-db/montagem.ts` (comuns aos motores);
 */
import { InvalidReadError, MYSQL_SYNTAX, buildQueryWith, serializeRow } from "../../montagem";
import type { ReadResult } from "../../leitura";
import type { ReadRequest } from "../../types";
import { queryMysql, type PoolMysql } from "./conexao";

export async function readMysqlTable(
  pool: PoolMysql,
  database: string,
  pedido: ReadRequest,
  allowed: ReadonlySet<string>,
  options: { limiteMax?: number } = {},
): Promise<ReadResult> {

  if (pedido.schema !== database) throw new InvalidReadError("schema_inexistente");
  const { text, values, limite: limit, offset } = buildQueryWith(MYSQL_SYNTAX, pedido, allowed, options);
  const resultado = await queryMysql<Record<string, unknown>>(pool, text, values);
  return {
    colunas: resultado.fields.map((f) => f.name),
    linhas: resultado.rows.map((l) => serializeRow(l, "0x")),
    limite: limit,
    offset,
  };
}


export async function executarReceitaMysql(
  pool: PoolMysql,
  _database: string,
  query: { sql: string; valores: unknown[]; tabelas: string[]; colunasPorTabela: Record<string, string[]> },
  maxResponseBytes: number,
  optionsLocal: { limiteMax: number },
): Promise<ReadResult & { truncado: boolean }> {
  const resultado = await queryMysql<Record<string, unknown>>(pool, query.sql, query.valores);

  const columns = resultado.fields.map((f) => f.name);
  let linhas = resultado.rows.map((l) => serializeRow(l, "0x"));


  const limitMax = Math.max(1, Math.floor(optionsLocal.limiteMax) || 1);
  let truncated = false;
  if (linhas.length > limitMax) {
    linhas = linhas.slice(0, limitMax);
    truncated = true;
  }


  const rowsReturned: Record<string, unknown>[] = [];
  let bytes = 0;
  for (const row of linhas) {
    const size = JSON.stringify(row).length;
    if (rowsReturned.length > 0 && bytes + size > maxResponseBytes) {
      truncated = true;
      break;
    }
    rowsReturned.push(row);
    bytes += size;
  }

  return {
    colunas: columns,
    linhas: rowsReturned,
    limite: limitMax,
    offset: 0,
    truncado: truncated,
  };
}
