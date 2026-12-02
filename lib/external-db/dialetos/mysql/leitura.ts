/**
 * Leitura paginada do MySQL. A montagem do SELECT e o vocabulário de filtros são
 * os de `lib/external-db/montagem.ts` (comuns aos motores);
 */
import { LeituraInvalidaError, SINTAXE_MYSQL, montarConsultaCom, serializarLinha } from "../../montagem";
import type { ResultadoDeLeitura } from "../../leitura";
import type { PedidoDeLeitura } from "../../types";
import { consultarMysql, type PoolMysql } from "./conexao";

export async function lerTabelaMysql(
  pool: PoolMysql,
  database: string,
  pedido: PedidoDeLeitura,
  allowed: ReadonlySet<string>,
  options: { limiteMax?: number } = {},
): Promise<ResultadoDeLeitura> {

  if (pedido.schema !== database) throw new LeituraInvalidaError("schema_inexistente");
  const { text, values, limite: limit, offset } = montarConsultaCom(SINTAXE_MYSQL, pedido, allowed, options);
  const resultado = await consultarMysql<Record<string, unknown>>(pool, text, values);
  return {
    colunas: resultado.fields.map((f) => f.name),
    linhas: resultado.rows.map((l) => serializarLinha(l, "0x")),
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
): Promise<ResultadoDeLeitura & { truncado: boolean }> {
  const resultado = await consultarMysql<Record<string, unknown>>(pool, query.sql, query.valores);

  const columns = resultado.fields.map((f) => f.name);
  let linhas = resultado.rows.map((l) => serializarLinha(l, "0x"));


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
