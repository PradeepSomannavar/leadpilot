import type { SupabaseClient } from "@supabase/supabase-js";
import type pg from "pg";

interface ErrorPg {
  message: string;
  code?: string;
}

export interface RespostaFalsa<T> {
  data: T | null;
  error: ErrorPg | null;
  count?: number | null;
}

function notImplemented(metodo: string): never {
  throw new Error(
    `[pg-como-supabase] '${metodo}' não está implementado. ` +
      "Implemente-o (com caso no teste do adaptador) em vez de contornar — " +
      "método ausente que devolvesse vazio faria o teste passar medindo nada.",
  );
}

function errorOf(e: unknown): ErrorPg {
  const bruto = e as { message?: string; code?: string };
  return { message: bruto?.message ?? String(e), code: bruto?.code };
}

function literalOfIs(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (value === true) return "true";
  if (value === false) return "false";
  return notImplemented(`is(${JSON.stringify(value)})`);
}

function listDoPostgrest(bruto: unknown): string[] {
  if (Array.isArray(bruto)) return bruto.map((x) => String(x));
  const text = String(bruto ?? "").trim();
  const inside = text.startsWith("(") && text.endsWith(")") ? text.slice(1, -1) : text;
  if (inside.trim() === "") return [];
  return fatiarInTop(inside).map((v) => v.trim().replace(/^"(.*)"$/, "$1"));
}


function columnsSql(columns: string): string {
  if (columns.trim() === "*") return "*";
  return fatiarInTop(columns)
    .map((c) => `"${c.trim()}"`)
    .join(", ");
}

function fatiarInTop(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of list) {
    if (ch === "(") depth += 1;
    if (ch === ")") depth -= 1;
    if (ch === "," && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim() !== "") parts.push(current);
  return parts;
}

interface Embed {
  alias: string;
  colunaFk: string;
  colunas: string;
}

function readEmbed(piece: string): Embed | null {
  const m = /^\s*([A-Za-z0-9_]+)\s*:\s*([A-Za-z0-9_]+)\s*\(([^]*)\)\s*$/.exec(piece);
  if (!m) return null;
  return { alias: m[1]!, colunaFk: m[2]!, colunas: m[3]! };
}

function embedSql(e: Embed, aliasExterno: string): string {
  const cols = fatiarInTop(e.colunas)
    .map((c) => `"${c.trim()}"`)
    .join(", ");
  return (
    `(select to_jsonb(emb) from (select ${cols} from public."${e.alias}" ` +
    `where "id" = ${aliasExterno}."${e.colunaFk}") emb) as "${e.alias}"`
  );
}

function projectionSql(columns: string, aliasExterno: string): { sql: string; temEmbed: boolean } {
  if (columns.trim() === "*") return { sql: "*", temEmbed: false };
  let hasEmbed = false;
  const sql = fatiarInTop(columns)
    .map((piece) => {
      const embed = readEmbed(piece);
      if (!embed) return `"${piece.trim()}"`;
      hasEmbed = true;
      return embedSql(embed, aliasExterno);
    })
    .join(", ");
  return { sql, temEmbed: hasEmbed };
}


function ouTemporal(expression: string): { coluna: string; operador: string; valor: string } {
  const m = /^([a-z_][a-z0-9_]*)\.is\.null,\1\.(lt|lte)\.(.+)$/.exec(expression);
  if (!m) return notImplemented(`or(${expression})`);
  return { coluna: m[1]!, operador: m[2] === "lt" ? "<" : "<=", valor: m[3]! };
}

class QueryPg<T> implements PromiseLike<RespostaFalsa<T[]>> {

  private filtros: Array<[string, string, unknown]> = [];
  private ordem: { coluna: string; asc: boolean } | null = null;
  private teto: number | null = null;
  private ou: ReturnType<typeof ouTemporal> | null = null;

  constructor(
    private readonly pool: pg.Pool,
    private readonly tabela: string,
    private readonly colunas: string,
    private readonly opcoes?: { count?: "exact"; head?: boolean },
  ) {}

  eq(column: string, value: unknown): this {
    this.filtros.push(["=", column, value]);
    return this;
  }

  or(expression: string): this { this.ou = ouTemporal(expression); return this; }

  is(column: string, value: unknown): this {
    this.filtros.push(["is", column, value]);
    return this;
  }

  not(column: string, operator: string, value: unknown): this {
    if (operator === "in") {
      this.filtros.push(["not = any", column, listDoPostgrest(value)]);
      return this;
    }
    if (operator === "eq") {
      this.filtros.push(["<>", column, value]);
      return this;
    }
    if (operator === "is") {
      this.filtros.push(["is not", column, value]);
      return this;
    }
    return notImplemented(`not(${operator})`);
  }

  lt(column: string, value: unknown): this {
    this.filtros.push(["<", column, value]);
    return this;
  }

  gt(column: string, value: unknown): this {
    this.filtros.push([">", column, value]);
    return this;
  }

  gte(column: string, value: unknown): this {
    this.filtros.push([">=", column, value]);
    return this;
  }

  lte(column: string, value: unknown): this {
    this.filtros.push(["<=", column, value]);
    return this;
  }

  order(column: string, opts?: { ascending?: boolean }): this {
    this.ordem = { coluna: column, asc: opts?.ascending !== false };
    return this;
  }

  limit(n: number): this {
    this.teto = n;
    return this;
  }

  in(column: string, values: readonly unknown[]): this {
    this.filtros.push(["= any", column, [...values]]);
    return this;
  }


  neq(): never {
    return notImplemented("neq");
  }

  private montar(countLocal = false): { texto: string; valores: unknown[] } {
    const values: unknown[] = [];
    const where = this.filtros.map(([op, c, v]) => {

      if (op === "is") return `"${c}" is ${literalOfIs(v)}`;
      if (op === "is not") return `"${c}" is not ${literalOfIs(v)}`;
      values.push(v);


      if (op === "= any") return `"${c}" = any($${values.length})`;
      if (op === "not = any") return `not ("${c}" = any($${values.length}))`;
      return `"${c}" ${op} $${values.length}`;
    });
    if (this.ou) {
      values.push(this.ou.valor);
      where.push(`("${this.ou.coluna}" is null or "${this.ou.coluna}" ${this.ou.operador} $${values.length})`);
    }
    const projection = projectionSql(this.colunas, "linha");
    let text = `select ${countLocal ? "count(*)::int as quantidade" : projection.sql} from public."${this.tabela}"`;


    if (projection.temEmbed) text += " linha";
    if (where.length > 0) text += ` where ${where.join(" and ")}`;
    if (this.ordem && !countLocal) text += ` order by "${this.ordem.coluna}" ${this.ordem.asc ? "asc" : "desc"}`;
    if (this.teto !== null && !countLocal) text += ` limit ${this.teto}`;
    return { texto: text, valores: values };
  }

  private async linhas(): Promise<{ rows: T[]; error: ErrorPg | null }> {
    const { texto: text, valores: values } = this.montar();
    try {
      const r = await this.pool.query(text, values);
      return { rows: r.rows as T[], error: null };
    } catch (e) {
      return { rows: [], error: errorOf(e) };
    }
  }


  async maybeSingle(): Promise<RespostaFalsa<T>> {
    const { rows, error } = await this.linhas();
    if (error) return { data: null, error };
    if (rows.length > 1) {
      return {
        data: null,
        error: { message: "JSON object requested, multiple (or no) rows returned", code: "PGRST116" },
      };
    }
    return { data: rows[0] ?? null, error: null };
  }


  async single(): Promise<RespostaFalsa<T>> {
    const { rows, error } = await this.linhas();
    if (error) return { data: null, error };
    if (rows.length !== 1) {
      return {
        data: null,
        error: { message: "JSON object requested, multiple (or no) rows returned", code: "PGRST116" },
      };
    }
    return { data: rows[0]!, error: null };
  }

  then<R_1 = RespostaFalsa<T[]>, R_2 = never>(
    toResolve?: ((v: RespostaFalsa<T[]>) => R_1 | PromiseLike<R_1>) | null,
    toReject?: ((r: unknown) => R_2 | PromiseLike<R_2>) | null,
  ): PromiseLike<R_1 | R_2> {
    const run = async (): Promise<RespostaFalsa<T[]>> => {
      try {
        let count: number | undefined;
        if (this.opcoes?.count === "exact") {
          const q = this.montar(true);
          const result = await this.pool.query(q.texto, q.valores);
          count = Number(result.rows[0]?.quantidade);
          if (!Number.isFinite(count)) throw new Error("pg_como_supabase_count_invalid");
          if (this.opcoes.head) return { data: null, error: null, count };
        }
        const { rows, error } = await this.linhas();
        return { data: error ? null : rows, error, ...(count === undefined ? {} : { count }) };
      } catch (error) { return { data: null, error: errorOf(error), count: null }; }
    };
    return run().then(toResolve, toReject);
  }
}


async function valuesOfWrite(pool: pg.Pool, table: string, row: Record<string, unknown>): Promise<unknown[]> {
  const keys = Object.keys(row);
  const arrays = keys.filter((k) => Array.isArray(row[k]));
  const json = new Set<string>();
  if (arrays.length > 0) {
    const types = await pool.query<{ attname: string }>(
      `select a.attname from pg_attribute a join pg_class c on c.oid=a.attrelid
       join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname=$1
       and a.attname=any($2::text[]) and a.atttypid in ('json'::regtype,'jsonb'::regtype) and not a.attisdropped`,
      [table, arrays],
    );
    for (const r of types.rows) json.add(r.attname);
  }
  return keys.map((k) => {
    const v = row[k];
    return v !== null && typeof v === "object" && (!Array.isArray(v) || json.has(k)) ? JSON.stringify(v) : v;
  });
}

class InsertionPg<T> implements PromiseLike<RespostaFalsa<null>> {
  private colunasDeVolta: string | null = null;

  constructor(
    private readonly pool: pg.Pool,
    private readonly tabela: string,
    private readonly linha: Record<string, unknown>,
  ) {}

  select(columns = "*"): this {
    this.colunasDeVolta = columns;
    return this;
  }

  private async montar(): Promise<{ texto: string; valores: unknown[] }> {
    const keys = Object.keys(this.linha);
    const values = await valuesOfWrite(this.pool, this.tabela, this.linha);
    const brands = keys.map((_, i) => `$${i + 1}`).join(", ");
    const text =
      `insert into public."${this.tabela}" (${keys.map((k) => `"${k}"`).join(", ")}) values (${brands})` +
      (this.colunasDeVolta ? ` returning ${columnsSql(this.colunasDeVolta)}` : "");
    return { texto: text, valores: values };
  }

  async single(): Promise<RespostaFalsa<T>> {
    try {
      const { texto: text, valores: values } = await this.montar();
      const r = await this.pool.query(text, values);
      return { data: (r.rows[0] ?? null) as T, error: null };
    } catch (e) {
      return { data: null, error: errorOf(e) };
    }
  }

  async maybeSingle(): Promise<RespostaFalsa<T>> {
    return this.single();
  }

  then<R_1 = RespostaFalsa<null>, R_2 = never>(
    toResolve?: ((v: RespostaFalsa<null>) => R_1 | PromiseLike<R_1>) | null,
    toReject?: ((r: unknown) => R_2 | PromiseLike<R_2>) | null,
  ): PromiseLike<R_1 | R_2> {
    return this.montar()
      .then(({ texto: text, valores: values }) => this.pool.query(text, values))
      .then(() => ({ data: null, error: null }) as RespostaFalsa<null>)
      .catch((e: unknown) => ({ data: null, error: errorOf(e) }) as RespostaFalsa<null>)
      .then(toResolve, toReject);
  }
}


class UpdatePg<T> implements PromiseLike<RespostaFalsa<unknown>> {

  private filtros: Array<[string, string, unknown]> = [];
  private colunasDeVolta: string | null = null;
  private ou: ReturnType<typeof ouTemporal> | null = null;

  constructor(
    private readonly pool: pg.Pool,
    private readonly tabela: string,
    private readonly patch: Record<string, unknown>,
  ) {}

  eq(column: string, value: unknown): this {
    this.filtros.push(["=", column, value]);
    return this;
  }

  lte(column: string, value: unknown): this { this.filtros.push(["<=", column, value]); return this; }
  or(expression: string): this { this.ou = ouTemporal(expression); return this; }

  is(column: string, value: unknown): this {
    this.filtros.push(["is", column, value]);
    return this;
  }


  not(column: string, operator: string, value: unknown): this {
    if (operator === "in") {
      this.filtros.push(["not = any", column, listDoPostgrest(value)]);
      return this;
    }
    if (operator === "eq") {
      this.filtros.push(["<>", column, value]);
      return this;
    }
    if (operator === "is") {
      this.filtros.push(["is not", column, value]);
      return this;
    }
    return notImplemented(`not(${operator})`);
  }

  select(columns = "*"): this {
    this.colunasDeVolta = columns;
    return this;
  }

  private async montar(): Promise<{ texto: string; valores: unknown[] }> {
    const values = await valuesOfWrite(this.pool, this.tabela, this.patch);
    const sets = Object.keys(this.patch).map((k, i) => `"${k}" = $${i + 1}`);
    const where = this.filtros.map(([op, c, v]) => {

      if (op === "is") return `"${c}" is ${literalOfIs(v)}`;
      if (op === "is not") return `"${c}" is not ${literalOfIs(v)}`;
      values.push(v);
      if (op === "not = any") return `not ("${c}" = any($${values.length}))`;
      return `"${c}" ${op} $${values.length}`;
    });
    if (this.ou) {
      values.push(this.ou.valor);
      where.push(`("${this.ou.coluna}" is null or "${this.ou.coluna}" ${this.ou.operador} $${values.length})`);
    }
    let text = `update public."${this.tabela}" set ${sets.join(", ")}`;
    if (where.length > 0) text += ` where ${where.join(" and ")}`;
    if (this.colunasDeVolta) text += ` returning ${columnsSql(this.colunasDeVolta)}`;
    return { texto: text, valores: values };
  }

  async maybeSingle(): Promise<RespostaFalsa<T>> {
    try {
      const { texto: text, valores: values } = await this.montar();
      const r = await this.pool.query(text, values);
      if (r.rows.length > 1) {
        return { data: null, error: { message: "multiple rows returned", code: "PGRST116" } };
      }
      return { data: (r.rows[0] ?? null) as T, error: null };
    } catch (e) {
      return { data: null, error: errorOf(e) };
    }
  }

  async single(): Promise<RespostaFalsa<T>> {
    const r = await this.maybeSingle();
    if (r.error) return r;
    if (r.data === null) {
      return { data: null, error: { message: "no rows returned", code: "PGRST116" } };
    }
    return r;
  }

  then<R_1 = RespostaFalsa<unknown>, R_2 = never>(
    toResolve?: ((v: RespostaFalsa<unknown>) => R_1 | PromiseLike<R_1>) | null,
    toReject?: ((r: unknown) => R_2 | PromiseLike<R_2>) | null,
  ): PromiseLike<R_1 | R_2> {
    const pediuReturn = this.colunasDeVolta !== null;
    return this.montar()
      .then(({ texto: text, valores: values }) => this.pool.query(text, values))
      .then(
        (r) =>
          ({ data: pediuReturn ? r.rows : null, error: null }) as RespostaFalsa<unknown>,
      )
      .catch((e: unknown) => ({ data: null, error: errorOf(e) }) as RespostaFalsa<unknown>)
      .then(toResolve, toReject);
  }
}

async function callRpc(
  pool: pg.Pool,
  name: string,
  args: Record<string, unknown>,
): Promise<RespostaFalsa<unknown>> {
  const keys = Object.keys(args);
  const values = keys.map((k) => {
    const v = args[k];
    return v !== null && typeof v === "object" && !Array.isArray(v) ? JSON.stringify(v) : v;
  });
  const nomeados = keys.map((k, i) => `${k} => $${i + 1}`).join(", ");
  try {
    const r = await pool.query(`select public."${name}"(${nomeados}) as valor`, values);
    return { data: (r.rows[0] as { valor: unknown } | undefined)?.valor ?? null, error: null };
  } catch (e) {
    return { data: null, error: errorOf(e) };
  }
}

export function pgComoSupabase(pool: pg.Pool): SupabaseClient {
  return {
    from(table: string) {
      return {
        select: (columns = "*", options?: { count?: "exact"; head?: boolean }) => new QueryPg(pool, table, columns, options),
        insert: (row: Record<string, unknown>) => new InsertionPg(pool, table, row),
        update: (patch: Record<string, unknown>) => new UpdatePg(pool, table, patch),
        delete: () => notImplemented("delete"),
        upsert: () => notImplemented("upsert"),
      };
    },
    rpc: (name: string, args: Record<string, unknown> = {}) => callRpc(pool, name, args),
  } as unknown as SupabaseClient;
}
