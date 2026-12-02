
import { consultarMysql, type PoolMysql } from "./conexao";
import type { TabelaExterna } from "../../types";

interface CatalogRow {
  schema: string;
  nome: string;
  tipo: string;
  coluna: string;
  tipo_dado: string;
  nulavel: string;
  posicao: number;

  chave_primaria: string | null;
  estimativa: string | number | null;
}

const SQL_CATALOG = `
  select
    c.table_schema      as \`schema\`,
    c.table_name        as nome,
    t.table_type        as tipo,
    c.column_name       as coluna,
    c.data_type         as tipo_dado,
    c.is_nullable       as nulavel,
    c.ordinal_position  as posicao,
    pk.colunas          as chave_primaria,
    coalesce(t.table_rows, 0) as estimativa
  from information_schema.columns c
  join information_schema.tables t
    on t.table_schema = c.table_schema and t.table_name = c.table_name
  left join (
    select s.table_name as nome,
           group_concat(s.column_name order by s.seq_in_index separator ',') as colunas
    from information_schema.statistics s
    where s.table_schema = ? and s.index_name = 'PRIMARY'
    group by s.table_name
  ) pk on pk.nome = c.table_name
  where c.table_schema = ?
    and t.table_type in ('BASE TABLE', 'VIEW')
`;

function typeOf(t: string): TabelaExterna["tipo"] {
  if (t === "BASE TABLE") return "tabela";
  if (t === "VIEW") return "view";
  return "outro";
}

function pkAsList(value: string | null): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((p) => p.trim())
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
        chavePrimaria: pkAsList(r.chave_primaria),
        estimativaLinhas: Math.max(0, Math.round(Number(r.estimativa) || 0)),
      };
      mapLocal.set(key, table);
    }
    table.colunas.push({
      nome: r.coluna,
      tipo: r.tipo_dado,
      nulavel: r.nulavel === "YES",
      posicao: Number(r.posicao),
    });
  }
  return [...mapLocal.values()];
}


export async function listarTabelasMysql(pool: PoolMysql, database: string): Promise<TabelaExterna[]> {
  const { rows } = await consultarMysql<CatalogRow>(
    pool,
    `${SQL_CATALOG} order by c.table_name, c.ordinal_position`,
    [database, database],
  );
  return group(rows);
}


export async function descreverTabelaMysql(
  pool: PoolMysql,
  database: string,
  schema: string,
  tableLocal: string,
): Promise<TabelaExterna | null> {
  if (schema !== database) return null;
  const { rows } = await consultarMysql<CatalogRow>(
    pool,
    `${SQL_CATALOG} and c.table_name = ? order by c.ordinal_position`,
    [database, database, tableLocal],
  );
  const [first] = group(rows);
  return first ?? null;
}

export async function colunasDaTabelaMysql(
  pool: PoolMysql,
  database: string,
  schema: string,
  tableLocal2: string,
): Promise<Set<string> | null> {
  const description = await descreverTabelaMysql(pool, database, schema, tableLocal2);
  if (!description) return null;
  return new Set(description.colunas.map((c) => c.nome));
}
