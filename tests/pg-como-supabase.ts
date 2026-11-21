import type { SupabaseClient } from "@supabase/supabase-js";
import type pg from "pg";

interface ErroPg {
  message: string;
  code?: string;
}

export interface RespostaFalsa<T> {
  data: T | null;
  error: ErroPg | null;
  count?: number | null;
}

function naoImplementado(metodo: string): never {
  throw new Error(
    `[pg-como-supabase] '${metodo}' não está implementado. ` +
      "Implemente-o (com caso no teste do adaptador) em vez de contornar — " +
      "método ausente que devolvesse vazio faria o teste passar medindo nada.",
  );
}

function erroDe(e: unknown): ErroPg {
  const bruto = e as { message?: string; code?: string };
  return { message: bruto?.message ?? String(e), code: bruto?.code };
}

function literalDeIs(valor: unknown): string {
  if (valor === null || valor === undefined) return "null";
  if (valor === true) return "true";
  if (valor === false) return "false";
  return naoImplementado(`is(${JSON.stringify(valor)})`);
}

function listaDoPostgrest(bruto: unknown): string[] {
  if (Array.isArray(bruto)) return bruto.map((x) => String(x));
  const texto = String(bruto ?? "").trim();
  const dentro = texto.startsWith("(") && texto.endsWith(")") ? texto.slice(1, -1) : texto;
  if (dentro.trim() === "") return [];
  return fatiarNoTopo(dentro).map((v) => v.trim().replace(/^"(.*)"$/, "$1"));
}

/** Aspas em cada coluna: `slug`, `position` e afins são palavras vivas no SQL. */
function colunasSql(colunas: string): string {
  if (colunas.trim() === "*") return "*";
  return fatiarNoTopo(colunas)
    .map((c) => `"${c.trim()}"`)
    .join(", ");
}

function fatiarNoTopo(lista: string): string[] {
  const partes: string[] = [];
  let profundidade = 0;
  let atual = "";
  for (const ch of lista) {
    if (ch === "(") profundidade += 1;
    if (ch === ")") profundidade -= 1;
    if (ch === "," && profundidade === 0) {
      partes.push(atual);
      atual = "";
      continue;
    }
    atual += ch;
  }
  if (atual.trim() !== "") partes.push(atual);
  return partes;
}

interface Embed {
  alias: string;
  colunaFk: string;
  colunas: string;
}

function lerEmbed(pedaco: string): Embed | null {
  const m = /^\s*([A-Za-z0-9_]+)\s*:\s*([A-Za-z0-9_]+)\s*\(([^]*)\)\s*$/.exec(pedaco);
  if (!m) return null;
  return { alias: m[1]!, colunaFk: m[2]!, colunas: m[3]! };
}

function embedSql(e: Embed, aliasExterno: string): string {
  const cols = fatiarNoTopo(e.colunas)
    .map((c) => `"${c.trim()}"`)
    .join(", ");
  return (
    `(select to_jsonb(emb) from (select ${cols} from public."${e.alias}" ` +
    `where "id" = ${aliasExterno}."${e.colunaFk}") emb) as "${e.alias}"`
  );
}

function projecaoSql(colunas: string, aliasExterno: string): { sql: string; temEmbed: boolean } {
  if (colunas.trim() === "*") return { sql: "*", temEmbed: false };
  let temEmbed = false;
  const sql = fatiarNoTopo(colunas)
    .map((pedaco) => {
      const embed = lerEmbed(pedaco);
      if (!embed) return `"${pedaco.trim()}"`;
      temEmbed = true;
      return embedSql(embed, aliasExterno);
    })
    .join(", ");
  return { sql, temEmbed };
}

/** Forma temporal usada pelos claims antigos: a condição continua no SQL. */
function ouTemporal(expressao: string): { coluna: string; operador: string; valor: string } {
  const m = /^([a-z_][a-z0-9_]*)\.is\.null,\1\.(lt|lte)\.(.+)$/.exec(expressao);
  if (!m) return naoImplementado(`or(${expressao})`);
  return { coluna: m[1]!, operador: m[2] === "lt" ? "<" : "<=", valor: m[3]! };
}

class ConsultaPg<T> implements PromiseLike<RespostaFalsa<T[]>> {
  /** [operador, coluna, valor] — o operador entra porque `.lt`/`.gt` existem. */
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

  eq(coluna: string, valor: unknown): this {
    this.filtros.push(["=", coluna, valor]);
    return this;
  }

  or(expressao: string): this { this.ou = ouTemporal(expressao); return this; }

  is(coluna: string, valor: unknown): this {
    this.filtros.push(["is", coluna, valor]);
    return this;
  }

  not(coluna: string, operador: string, valor: unknown): this {
    if (operador === "in") {
      this.filtros.push(["not = any", coluna, listaDoPostgrest(valor)]);
      return this;
    }
    if (operador === "eq") {
      this.filtros.push(["<>", coluna, valor]);
      return this;
    }
    if (operador === "is") {
      this.filtros.push(["is not", coluna, valor]);
      return this;
    }
    return naoImplementado(`not(${operador})`);
  }

  lt(coluna: string, valor: unknown): this {
    this.filtros.push(["<", coluna, valor]);
    return this;
  }

  gt(coluna: string, valor: unknown): this {
    this.filtros.push([">", coluna, valor]);
    return this;
  }

  gte(coluna: string, valor: unknown): this {
    this.filtros.push([">=", coluna, valor]);
    return this;
  }

  lte(coluna: string, valor: unknown): this {
    this.filtros.push(["<=", coluna, valor]);
    return this;
  }

  order(coluna: string, opts?: { ascending?: boolean }): this {
    this.ordem = { coluna, asc: opts?.ascending !== false };
    return this;
  }

  limit(n: number): this {
    this.teto = n;
    return this;
  }

  in(coluna: string, valores: readonly unknown[]): this {
    this.filtros.push(["= any", coluna, [...valores]]);
    return this;
  }

  /** Presentes para ESTOURAR: o código que os usar precisa de implementação real. */
  neq(): never {
    return naoImplementado("neq");
  }

  private montar(contagem = false): { texto: string; valores: unknown[] } {
    const valores: unknown[] = [];
    const onde = this.filtros.map(([op, c, v]) => {
      // `is` não gasta placeholder: a palavra entra inline.
      if (op === "is") return `"${c}" is ${literalDeIs(v)}`;
      if (op === "is not") return `"${c}" is not ${literalDeIs(v)}`;
      valores.push(v);
      // `= any` recebe o array inteiro num placeholder só; os demais operadores
      // são infixos comuns.
      if (op === "= any") return `"${c}" = any($${valores.length})`;
      if (op === "not = any") return `not ("${c}" = any($${valores.length}))`;
      return `"${c}" ${op} $${valores.length}`;
    });
    if (this.ou) {
      valores.push(this.ou.valor);
      onde.push(`("${this.ou.coluna}" is null or "${this.ou.coluna}" ${this.ou.operador} $${valores.length})`);
    }
    const projecao = projecaoSql(this.colunas, "linha");
    let texto = `select ${contagem ? "count(*)::int as quantidade" : projecao.sql} from public."${this.tabela}"`;
    // O alias só entra quando há embed: a subquery precisa apontar para a
    // coluna de FK DA LINHA EXTERNA, e sem alias a referência seria ambígua.
    if (projecao.temEmbed) texto += " linha";
    if (onde.length > 0) texto += ` where ${onde.join(" and ")}`;
    if (this.ordem && !contagem) texto += ` order by "${this.ordem.coluna}" ${this.ordem.asc ? "asc" : "desc"}`;
    if (this.teto !== null && !contagem) texto += ` limit ${this.teto}`;
    return { texto, valores };
  }

  private async linhas(): Promise<{ rows: T[]; error: ErroPg | null }> {
    const { texto, valores } = this.montar();
    try {
      const r = await this.pool.query(texto, valores);
      return { rows: r.rows as T[], error: null };
    } catch (e) {
      return { rows: [], error: erroDe(e) };
    }
  }

  /** Zero linhas → `data: null` SEM erro. Mais de uma → ERRO, como o PostgREST. */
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

  /** Exige exatamente uma. Zero também é erro — a diferença para `maybeSingle`. */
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

  then<R1 = RespostaFalsa<T[]>, R2 = never>(
    aoResolver?: ((v: RespostaFalsa<T[]>) => R1 | PromiseLike<R1>) | null,
    aoRejeitar?: ((r: unknown) => R2 | PromiseLike<R2>) | null,
  ): PromiseLike<R1 | R2> {
    const executar = async (): Promise<RespostaFalsa<T[]>> => {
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
      } catch (error) { return { data: null, error: erroDe(error), count: null }; }
    };
    return executar().then(aoResolver, aoRejeitar);
  }
}

/** O driver pg codifica [] como array SQL. Só colunas JSON recebem JSON.stringify. */
async function valoresDeEscrita(pool: pg.Pool, tabela: string, linha: Record<string, unknown>): Promise<unknown[]> {
  const chaves = Object.keys(linha);
  const arrays = chaves.filter((k) => Array.isArray(linha[k]));
  const json = new Set<string>();
  if (arrays.length > 0) {
    const tipos = await pool.query<{ attname: string }>(
      `select a.attname from pg_attribute a join pg_class c on c.oid=a.attrelid
       join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname=$1
       and a.attname=any($2::text[]) and a.atttypid in ('json'::regtype,'jsonb'::regtype) and not a.attisdropped`,
      [tabela, arrays],
    );
    for (const r of tipos.rows) json.add(r.attname);
  }
  return chaves.map((k) => {
    const v = linha[k];
    return v !== null && typeof v === "object" && (!Array.isArray(v) || json.has(k)) ? JSON.stringify(v) : v;
  });
}

class InsercaoPg<T> implements PromiseLike<RespostaFalsa<null>> {
  private colunasDeVolta: string | null = null;

  constructor(
    private readonly pool: pg.Pool,
    private readonly tabela: string,
    private readonly linha: Record<string, unknown>,
  ) {}

  select(colunas = "*"): this {
    this.colunasDeVolta = colunas;
    return this;
  }

  private async montar(): Promise<{ texto: string; valores: unknown[] }> {
    const chaves = Object.keys(this.linha);
    const valores = await valoresDeEscrita(this.pool, this.tabela, this.linha);
    const marcas = chaves.map((_, i) => `$${i + 1}`).join(", ");
    const texto =
      `insert into public."${this.tabela}" (${chaves.map((k) => `"${k}"`).join(", ")}) values (${marcas})` +
      (this.colunasDeVolta ? ` returning ${colunasSql(this.colunasDeVolta)}` : "");
    return { texto, valores };
  }

  async single(): Promise<RespostaFalsa<T>> {
    try {
      const { texto, valores } = await this.montar();
      const r = await this.pool.query(texto, valores);
      return { data: (r.rows[0] ?? null) as T, error: null };
    } catch (e) {
      return { data: null, error: erroDe(e) };
    }
  }

  async maybeSingle(): Promise<RespostaFalsa<T>> {
    return this.single();
  }

  then<R1 = RespostaFalsa<null>, R2 = never>(
    aoResolver?: ((v: RespostaFalsa<null>) => R1 | PromiseLike<R1>) | null,
    aoRejeitar?: ((r: unknown) => R2 | PromiseLike<R2>) | null,
  ): PromiseLike<R1 | R2> {
    return this.montar()
      .then(({ texto, valores }) => this.pool.query(texto, valores))
      .then(() => ({ data: null, error: null }) as RespostaFalsa<null>)
      .catch((e: unknown) => ({ data: null, error: erroDe(e) }) as RespostaFalsa<null>)
      .then(aoResolver, aoRejeitar);
  }
}


class AtualizacaoPg<T> implements PromiseLike<RespostaFalsa<unknown>> {
  /** [operador, coluna, valor] — mesmo contrato do `ConsultaPg`. */
  private filtros: Array<[string, string, unknown]> = [];
  private colunasDeVolta: string | null = null;
  private ou: ReturnType<typeof ouTemporal> | null = null;

  constructor(
    private readonly pool: pg.Pool,
    private readonly tabela: string,
    private readonly patch: Record<string, unknown>,
  ) {}

  eq(coluna: string, valor: unknown): this {
    this.filtros.push(["=", coluna, valor]);
    return this;
  }

  lte(coluna: string, valor: unknown): this { this.filtros.push(["<=", coluna, valor]); return this; }
  or(expressao: string): this { this.ou = ouTemporal(expressao); return this; }

  is(coluna: string, valor: unknown): this {
    this.filtros.push(["is", coluna, valor]);
    return this;
  }

  /** `.not(coluna, operador, valor)` — a negação textual do PostgREST. */
  not(coluna: string, operador: string, valor: unknown): this {
    if (operador === "in") {
      this.filtros.push(["not = any", coluna, listaDoPostgrest(valor)]);
      return this;
    }
    if (operador === "eq") {
      this.filtros.push(["<>", coluna, valor]);
      return this;
    }
    if (operador === "is") {
      this.filtros.push(["is not", coluna, valor]);
      return this;
    }
    return naoImplementado(`not(${operador})`);
  }

  select(colunas = "*"): this {
    this.colunasDeVolta = colunas;
    return this;
  }

  private async montar(): Promise<{ texto: string; valores: unknown[] }> {
    const valores = await valoresDeEscrita(this.pool, this.tabela, this.patch);
    const sets = Object.keys(this.patch).map((k, i) => `"${k}" = $${i + 1}`);
    const onde = this.filtros.map(([op, c, v]) => {
      // `is` não gasta placeholder: a palavra entra inline.
      if (op === "is") return `"${c}" is ${literalDeIs(v)}`;
      if (op === "is not") return `"${c}" is not ${literalDeIs(v)}`;
      valores.push(v);
      if (op === "not = any") return `not ("${c}" = any($${valores.length}))`;
      return `"${c}" ${op} $${valores.length}`;
    });
    if (this.ou) {
      valores.push(this.ou.valor);
      onde.push(`("${this.ou.coluna}" is null or "${this.ou.coluna}" ${this.ou.operador} $${valores.length})`);
    }
    let texto = `update public."${this.tabela}" set ${sets.join(", ")}`;
    if (onde.length > 0) texto += ` where ${onde.join(" and ")}`;
    if (this.colunasDeVolta) texto += ` returning ${colunasSql(this.colunasDeVolta)}`;
    return { texto, valores };
  }

  async maybeSingle(): Promise<RespostaFalsa<T>> {
    try {
      const { texto, valores } = await this.montar();
      const r = await this.pool.query(texto, valores);
      if (r.rows.length > 1) {
        return { data: null, error: { message: "multiple rows returned", code: "PGRST116" } };
      }
      return { data: (r.rows[0] ?? null) as T, error: null };
    } catch (e) {
      return { data: null, error: erroDe(e) };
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

  then<R1 = RespostaFalsa<unknown>, R2 = never>(
    aoResolver?: ((v: RespostaFalsa<unknown>) => R1 | PromiseLike<R1>) | null,
    aoRejeitar?: ((r: unknown) => R2 | PromiseLike<R2>) | null,
  ): PromiseLike<R1 | R2> {
    const pediuRetorno = this.colunasDeVolta !== null;
    return this.montar()
      .then(({ texto, valores }) => this.pool.query(texto, valores))
      .then(
        (r) =>
          ({ data: pediuRetorno ? r.rows : null, error: null }) as RespostaFalsa<unknown>,
      )
      .catch((e: unknown) => ({ data: null, error: erroDe(e) }) as RespostaFalsa<unknown>)
      .then(aoResolver, aoRejeitar);
  }
}

async function chamarRpc(
  pool: pg.Pool,
  nome: string,
  args: Record<string, unknown>,
): Promise<RespostaFalsa<unknown>> {
  const chaves = Object.keys(args);
  const valores = chaves.map((k) => {
    const v = args[k];
    return v !== null && typeof v === "object" && !Array.isArray(v) ? JSON.stringify(v) : v;
  });
  const nomeados = chaves.map((k, i) => `${k} => $${i + 1}`).join(", ");
  try {
    const r = await pool.query(`select public."${nome}"(${nomeados}) as valor`, valores);
    return { data: (r.rows[0] as { valor: unknown } | undefined)?.valor ?? null, error: null };
  } catch (e) {
    return { data: null, error: erroDe(e) };
  }
}

export function pgComoSupabase(pool: pg.Pool): SupabaseClient {
  return {
    from(tabela: string) {
      return {
        select: (colunas = "*", opcoes?: { count?: "exact"; head?: boolean }) => new ConsultaPg(pool, tabela, colunas, opcoes),
        insert: (linha: Record<string, unknown>) => new InsercaoPg(pool, tabela, linha),
        update: (patch: Record<string, unknown>) => new AtualizacaoPg(pool, tabela, patch),
        delete: () => naoImplementado("delete"),
        upsert: () => naoImplementado("upsert"),
      };
    },
    rpc: (nome: string, args: Record<string, unknown> = {}) => chamarRpc(pool, nome, args),
  } as unknown as SupabaseClient;
}
