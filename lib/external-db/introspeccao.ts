
import type pg from "pg";

import { consultar } from "./conexao";
import type { TabelaExterna } from "./types";

interface CatalogRow {
  schema: string;
  nome: string;
  tipo: string;
  coluna: string;
  tipo_dado: string;
  nulavel: string;
  posicao: number;

  chave_primaria: string[] | string | null;
  estimativa: string | number;
}

const SQL_CATALOG = `
  select
    c.table_schema      as schema,
    c.table_name        as nome,
    t.table_type        as tipo,
    c.column_name       as coluna,
    c.data_type         as tipo_dado,
    c.is_nullable       as nulavel,
    c.ordinal_position  as posicao,
    pk.colunas          as chave_primaria,
    coalesce(cl.reltuples, 0) as estimativa
  from information_schema.columns c
  join information_schema.tables t
    on t.table_schema = c.table_schema and t.table_name = c.table_name
  left join pg_catalog.pg_namespace n
    on n.nspname = c.table_schema
  left join pg_catalog.pg_class cl
    on cl.relname = c.table_name and cl.relnamespace = n.oid
    left join (
      select i.indrelid, array_agg(a.attname order by k.ord)::text[] as colunas
      from pg_catalog.pg_index i
    cross join lateral unnest(i.indkey) with ordinality as k(attnum, ord)
    join pg_catalog.pg_attribute a
      on a.attrelid = i.indrelid and a.attnum = k.attnum
    where i.indisprimary
    group by i.indrelid
  ) pk on pk.indrelid = cl.oid
  where c.table_schema not in ('pg_catalog', 'information_schema', 'pg_toast')
    and t.table_type in ('BASE TABLE', 'VIEW')
`;

function typeOf(t: string): TabelaExterna["tipo"] {
  if (t === "BASE TABLE") return "tabela";
  if (t === "VIEW") return "view";
  return "outro";
}


function normalizePk(value: string[] | string | null | undefined): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v));
  if (typeof value !== "string") return [];
  const internal = value.trim().replace(/^\{/, "").replace(/\}$/, "").trim();
  if (!internal) return [];
  return internal
    .split(",")
    .map((part) => part.trim().replace(/^"(.*)"$/, "$1"))
    .filter(Boolean);
}

function group(rows: CatalogRow[]): TabelaExterna[] {
  const mapLocal = new Map<string, TabelaExterna>();
  for (const r of rows) {
    const key = `${r.schema}\u0000${r.nome}`;
    let table = mapLocal.get(key);
    if (!table) {
      table = {
        schema: r.schema,
        nome: r.nome,
        tipo: typeOf(r.tipo),
        colunas: [],
        chavePrimaria: normalizePk(r.chave_primaria),
        estimativaLinhas: Math.max(0, Math.round(Number(r.estimativa) || 0)),
      };
      mapLocal.set(key, table);
    }
    table.colunas.push({
      nome: r.coluna,
      tipo: r.tipo_dado,
      nulavel: r.nulavel === "YES",
      posicao: r.posicao,
    });
  }
  return [...mapLocal.values()];
}


export async function listarTabelas(pool: pg.Pool): Promise<TabelaExterna[]> {
  const { rows } = await consultar<CatalogRow>(
    pool,
    `${SQL_CATALOG} order by c.table_schema, c.table_name, c.ordinal_position`,
  );
  return group(rows);
}


export async function descreverTabela(
  pool: pg.Pool,
  schema: string,
  tableLocal: string,
): Promise<TabelaExterna | null> {
  const { rows } = await consultar<CatalogRow>(
    pool,
    `${SQL_CATALOG}
      and c.table_schema = $1 and c.table_name = $2
     order by c.ordinal_position`,
    [schema, tableLocal],
  );
  const [first] = group(rows);
  return first ?? null;
}


export async function colunasDaTabela(
  pool: pg.Pool,
  schema: string,
  tableLocal2: string,
): Promise<Set<string> | null> {
  const description = await descreverTabela(pool, schema, tableLocal2);
  if (!description) return null;
  return new Set(description.colunas.map((c) => c.nome));
}
