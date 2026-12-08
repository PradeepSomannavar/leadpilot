import { beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import type { SupabaseClient } from "@supabase/supabase-js";

import { registerHandler, type EventRow, type HandlerResult } from "@/lib/event-log/dispatcher";
import { drainExclusively } from "@/lib/event-log/trava-do-dreno";
import { GOV_ORG, seedGov, sql, lastLine } from "./gov-helpers";

function sqlString(v: string): string {
  return `'${v.replace(/'/g, "''")}'`;
}

function sqlLiteral(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (typeof v === "number") return String(v);
  if (typeof v === "boolean") return v ? "true" : "false";
  if (Array.isArray(v)) return `ARRAY[${v.map((x) => sqlString(String(x))).join(",")}]::text[]`;
  return sqlString(String(v));
}

type FilterOp = "eq" | "neq" | "lte" | "lt" | "in" | "or";
interface Filter {
  op: FilterOp;
  col?: string;
  val?: unknown;
  raw?: string;
}

class FakeQuery implements PromiseLike<{ data: unknown; error: { message: string } | null }> {
  private mode: "select" | "update" | null = null;
  private selectCols = "*";
  private selectAfterUpdate = false;
  private updateData: Record<string, unknown> | null = null;
  private filtros: Filter[] = [];
  private orderCol?: string;
  private orderAsc = true;
  private limitN?: number;

  constructor(private table: string) {}

  select(cols: string): this {
    if (this.mode === "update") {
      this.selectAfterUpdate = true;
      this.selectCols = cols;
      return this;
    }
    this.mode = "select";
    this.selectCols = cols;
    return this;
  }

  update(date: Record<string, unknown>): this {
    this.mode = "update";
    this.updateData = date;
    return this;
  }

  eq(col: string, val: unknown): this {
    this.filtros.push({ op: "eq", col, val });
    return this;
  }

  neq(col: string, val: unknown): this {
    this.filtros.push({ op: "neq", col, val });
    return this;
  }

  lte(col: string, val: unknown): this {
    this.filtros.push({ op: "lte", col, val });
    return this;
  }

  lt(col: string, val: unknown): this {
    this.filtros.push({ op: "lt", col, val });
    return this;
  }

  in(col: string, val: unknown[]): this {
    this.filtros.push({ op: "in", col, val });
    return this;
  }

  or(raw: string): this {
    this.filtros.push({ op: "or", raw });
    return this;
  }

  order(col: string, opts: { ascending: boolean }): this {
    this.orderCol = col;
    this.orderAsc = opts.ascending;
    return this;
  }

  limit(n: number): this {
    this.limitN = n;
    return this;
  }

  private buildWhere(): string {
    if (!this.filtros.length) return "";
    const clausulas = this.filtros.map((f) => {
      if (f.op === "eq") return `${f.col} = ${sqlLiteral(f.val)}`;
      if (f.op === "neq") return `${f.col} <> ${sqlLiteral(f.val)}`;
      if (f.op === "lte") return `${f.col} <= ${sqlLiteral(f.val)}`;
      if (f.op === "lt") return `${f.col} < ${sqlLiteral(f.val)}`;
      if (f.op === "in") return `${f.col} in (${(f.val as unknown[]).map(sqlLiteral).join(",")})`;

      const parts = f.raw!.split(",").map((p) => {
        const [col, kind, ...rest] = p.split(".");
        const arg = rest.join(".");
        if (kind === "is" && arg === "null") return `${col} is null`;
        if (kind === "lte") return `${col} <= ${sqlLiteral(arg)}`;
        throw new Error(`fakeAdminClient: cláusula .or() não suportada: ${p}`);
      });
      return `(${parts.join(" or ")})`;
    });
    return ` where ${clausulas.join(" and ")}`;
  }

  private toSql(): string {
    if (this.mode === "select") {
      let q = `select ${this.selectCols} from public.${this.table}${this.buildWhere()}`;
      if (this.orderCol) q += ` order by ${this.orderCol} ${this.orderAsc ? "asc" : "desc"}`;
      if (this.limitN !== undefined) q += ` limit ${this.limitN}`;
      return q;
    }
    if (this.mode === "update") {
      const sets = Object.entries(this.updateData!)
        .map(([k, v]) => `${k} = ${sqlLiteral(v)}`)
        .join(", ");
      let q = `update public.${this.table} set ${sets}${this.buildWhere()}`;
      if (this.selectAfterUpdate) q += ` returning ${this.selectCols}`;
      return q;
    }
    throw new Error("fakeAdminClient: nenhum modo (.select()/.update()) definido");
  }

  private async execute(): Promise<{ data: unknown; error: { message: string } | null }> {
    try {
      const needsOfRows = this.mode === "select" || this.selectAfterUpdate;
      if (needsOfRows) {
        const internal = this.toSql();
        const envolto =
          this.mode === "update"
            ? `with w as (${internal}) select coalesce(json_agg(w), '[]') from w;`
            : `select coalesce(json_agg(t), '[]') from (${internal}) t;`;
        return { data: JSON.parse(sql(envolto)), error: null };
      }
      sql(`${this.toSql()};`);
      return { data: null, error: null };
    } catch (err) {
      return { data: null, error: { message: (err as Error).message } };
    }
  }

  then<T_1 = { data: unknown; error: { message: string } | null }, T_2 = never>(
    onfulfilled?: ((v: { data: unknown; error: { message: string } | null }) => T_1 | PromiseLike<T_1>) | null,
    onrejected?: ((r: unknown) => T_2 | PromiseLike<T_2>) | null,
  ): PromiseLike<T_1 | T_2> {
    return this.execute().then(onfulfilled, onrejected);
  }
}

function fakeAdminClient(): SupabaseClient {
  return { from: (table: string) => new FakeQuery(table) } as unknown as SupabaseClient;
}


const pool = new pg.Pool({
  host: "127.0.0.1",
  port: Number(process.env.TEST_DB_PORT ?? 54329),
  user: "postgres",
  password: "postgres",
  database: "postgres",
  max: 4,
});

function emit(type: string): string {
  const out = sql(
    `select public.emit_event('${type}', 'test', null, '{}'::jsonb, '{}'::jsonb, '${GOV_ORG}');`,
  );
  return lastLine(out);
}

function stateOfQueue(ids: string[]): Record<string, string> {
  const out = sql(
    `select coalesce(json_agg(t), '[]') from (
       select id, status from public.event_log
        where id in (${ids.map((i) => `'${i}'`).join(",")})
     ) t;`,
  );
  const rowsLocal = JSON.parse(out) as Array<{ id: string; status: string }>;
  return Object.fromEntries(rowsLocal.map((l) => [l.id, l.status]));
}

const executions: string[] = [];
let toSignInInHandler: (() => void) | null = null;

const TYPE = "test.drain_unico_por_vez";
registerHandler({
  key: "test-drain-unico-por-vez",
  naOrgParada: "roda",
  events: [TYPE],
  async handle(row: EventRow): Promise<HandlerResult> {
    executions.push(row.id);
    const signal = toSignInInHandler;
    toSignInInHandler = null;
    signal?.();


    await new Promise((r) => setTimeout(r, 50));
    return { consumer_key: "test-drain-unico-por-vez", status: "ok" };
  },
});

beforeAll(() => {
  seedGov();
});

describe("event_log: one drain at a time (bank pass lock)", () => {
  it("(a) two concurrent passes: each event executes ONE time and only one pass works", async () => {
    const ids = [emit(TYPE), emit(TYPE), emit(TYPE)];
    executions.length = 0;

    let signal!: () => void;
    const enteredInHandler = new Promise<void>((r) => (signal = r));
    toSignInInHandler = signal;


    const first = drainExclusively(fakeAdminClient(), { pool });
    await enteredInHandler;
    const second = await drainExclusively(fakeAdminClient(), { pool });
    const summaryFirst = await first;


    expect([...executions].sort()).toEqual([...ids].sort());
    expect(stateOfQueue(ids), "as três linhas devem terminar em done").toEqual(
      Object.fromEntries(ids.map((i) => [i, "done"])),
    );


    expect(second, "a segunda passada deveria devolver o campo de pulo").toEqual({
      ok: true,
      pulado: "outro_dreno",
    });
    expect(summaryFirst, "a primeira passada processou o lote").toMatchObject({
      scanned: 3,
      done: 3,
    });
  });

  it("(b) whoever does not take the lock has no effect: counters reset", async () => {
    const ids = [emit(TYPE), emit(TYPE)];
    executions.length = 0;

    let signal!: () => void;
    const enteredInHandler = new Promise<void>((r) => (signal = r));
    toSignInInHandler = signal;

    const first = drainExclusively(fakeAdminClient(), { pool });
    await enteredInHandler;
    const second = await drainExclusively(fakeAdminClient(), { pool });
    await first;


    expect(Object.keys(second as object).sort()).toEqual(["ok", "pulado"]);
    expect(executions).toHaveLength(ids.length);
    expect(stateOfQueue(ids)).toEqual(Object.fromEntries(ids.map((i) => [i, "done"])));
  });

  it("(c) empty queue responds to normal summary (200), without skip field", async () => {
    const summary = await drainExclusively(fakeAdminClient(), { pool });
    expect(summary).not.toHaveProperty("pulado");
    expect(summary).toMatchObject({ scanned: 0, done: 0, retried: 0, failed: 0, dead: 0 });
  });

  it("(d) the lock is RELEASED at the end of the pass: the next pass picks up again", async () => {
    const id = emit(TYPE);
    executions.length = 0;
    const summary = await drainExclusively(fakeAdminClient(), { pool });
    expect(summary).not.toHaveProperty("pulado");
    expect(executions).toEqual([id]);


    const outside = await pool.connect();
    try {
      const { rows } = await outside.query<{ locked: boolean }>(
        "select pg_try_advisory_lock(hashtextextended('event-log:drain', 0)) as locked",
      );
      expect(rows[0]?.locked, "a passada terminou e deixou a trava presa").toBe(true);
      await outside.query("select pg_advisory_unlock(hashtextextended('event-log:drain', 0))");
    } finally {
      outside.release();
    }
  });
});
