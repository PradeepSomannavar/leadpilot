import { describe, it, expect, beforeAll } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { registerHandler, type EventRow, type HandlerResult } from "@/lib/event-log/dispatcher";
import { drainEventLog } from "@/lib/event-log/drain";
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

type FilterOp = "eq" | "neq" | "lte" | "lt" | "in" | "not_in" | "or";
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
  private filters: Filter[] = [];
  private orderCol?: string;
  private orderAsc = true;
  private limitN?: number;

  constructor(
    private table: string,
    private antesDoClaim?: () => Promise<void>,
  ) {}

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
    this.filters.push({ op: "eq", col, val });
    return this;
  }

  lte(col: string, val: unknown): this {
    this.filters.push({ op: "lte", col, val });
    return this;
  }

  lt(col: string, val: unknown): this {
    this.filters.push({ op: "lt", col, val });
    return this;
  }

  neq(col: string, val: unknown): this {
    this.filters.push({ op: "neq", col, val });
    return this;
  }

  not(col: string, op: string, raw: string): this {
    if (op !== "in") throw new Error(`fakeAdminClient: unsupported .not() op: ${op}`);
    const vals = raw.replace(/^\(|\)$/g, "").split(",").filter(Boolean);
    this.filters.push({ op: "not_in", col, val: vals });
    return this;
  }

  in(col: string, val: unknown[]): this {
    this.filters.push({ op: "in", col, val });
    return this;
  }

  or(raw: string): this {
    this.filters.push({ op: "or", raw });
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
    if (!this.filters.length) return "";
    const clauses = this.filters.map((f) => {
      if (f.op === "eq") return `${f.col} = ${sqlLiteral(f.val)}`;
      if (f.op === "neq") return `${f.col} <> ${sqlLiteral(f.val)}`;
      if (f.op === "not_in")
        return `${f.col} not in (${(f.val as unknown[]).map(sqlLiteral).join(",")})`;
      if (f.op === "lte") return `${f.col} <= ${sqlLiteral(f.val)}`;
      if (f.op === "lt") return `${f.col} < ${sqlLiteral(f.val)}`;
      if (f.op === "in") return `${f.col} in (${(f.val as unknown[]).map(sqlLiteral).join(",")})`;
      if (f.op === "or") {

        const parts = f.raw!.split(",").map((p) => {
          const [col, kind, ...rest] = p.split(".");
          const arg = rest.join(".");
          if (kind === "is" && arg === "null") return `${col} is null`;
          if (kind === "lte") return `${col} <= ${sqlLiteral(arg)}`;
          throw new Error(`fakeAdminClient: unsupported .or() clause: ${p}`);
        });
        return `(${parts.join(" or ")})`;
      }
      throw new Error(`unsupported filter op: ${f.op}`);
    });
    return ` where ${clauses.join(" and ")}`;
  }

  private toSql(): string {
    if (this.mode === "select") {
      let q = `select ${this.selectCols} from public.${this.table}${this.buildWhere()}`;
      if (this.orderCol) q += ` order by ${this.orderCol} ${this.orderAsc ? "asc" : "desc"}`;
      if (this.limitN !== undefined) q += ` limit ${this.limitN}`;
      return q;
    }
    if (this.mode === "update") {
      const setClauses = Object.entries(this.updateData!)
        .map(([k, v]) => `${k} = ${sqlLiteral(v)}`)
        .join(", ");
      let q = `update public.${this.table} set ${setClauses}${this.buildWhere()}`;
      if (this.selectAfterUpdate) q += ` returning ${this.selectCols}`;
      return q;
    }
    throw new Error("fakeAdminClient: no mode set (.select()/.update() not called)");
  }

  private async execute(): Promise<{ data: unknown; error: { message: string } | null }> {
    try {
      if (this.mode === "update" && this.updateData?.status === "processing") {
        await this.antesDoClaim?.();
      }
      const needsRows = this.mode === "select" || this.selectAfterUpdate;
      if (needsRows) {
        const inner = this.toSql();
        const wrapped =
          this.mode === "update"
            ? `with w as (${inner}) select coalesce(json_agg(w), '[]') from w;`
            : `select coalesce(json_agg(t), '[]') from (${inner}) t;`;
        const out = sql(wrapped);
        return { data: JSON.parse(out), error: null };
      }
      sql(`${this.toSql()};`);
      return { data: null, error: null };
    } catch (err) {
      return { data: null, error: { message: (err as Error).message } };
    }
  }

  then<TResult1 = { data: unknown; error: { message: string } | null }, TResult2 = never>(
    onfulfilled?: ((value: { data: unknown; error: { message: string } | null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }
}

function fakeAdminClient(beforeOfClaim?: () => Promise<void>): SupabaseClient {


  let pending = beforeOfClaim;
  const intercalar = async () => {
    const execute = pending;
    pending = undefined;
    await execute?.();
  };
  return { from: (table: string) => new FakeQuery(table, intercalar) } as unknown as SupabaseClient;
}

function emitDrainCase(mode: string, eventType = "test.drain_case"): string {
  const out = sql(
    `select public.emit_event('${eventType}', 'test', null, '{"mode":"${mode}"}'::jsonb, '{}'::jsonb, '${GOV_ORG}');`,
  );
  return lastLine(out);
}

function rowState(id: string): {
  status: string;
  attempts: number;
  consumed_by: string[];
  last_error: string | null;
  next_attempt_at: string | null;
} {
  const out = sql(
    `select coalesce(json_agg(t), '[]') from (
       select status, attempts, consumed_by, last_error, next_attempt_at
       from public.event_log where id = '${id}'
     ) t;`,
  );
  const rows = JSON.parse(out);
  if (!rows.length) throw new Error(`event_log row ${id} not found`);
  return rows[0];
}

const calls: string[] = [];
registerHandler({
  key: "test-drain-handler",
  naOrgParada: "roda",
  events: ["test.drain_case"],
  async handle(row: EventRow): Promise<HandlerResult> {
    calls.push(row.id);
    const mode = String(row.payload.mode ?? "ok");
    if (mode === "error") return { consumer_key: "test-drain-handler", status: "error", detail: "boom" };
    if (mode === "retry")
      return {
        consumer_key: "test-drain-handler",
        status: "retry",
        retry_at: new Date(Date.now() + 3600_000).toISOString(),
      };
    return { consumer_key: "test-drain-handler", status: "ok" };
  },
});



registerHandler({
  key: "test-drain-multi-err",
  naOrgParada: "roda",
  events: ["test.drain_multi"],
  async handle(): Promise<HandlerResult> {
    return { consumer_key: "test-drain-multi-err", status: "error", detail: "multi-boom" };
  },
});
registerHandler({
  key: "test-drain-multi-retry",
  naOrgParada: "roda",
  events: ["test.drain_multi"],
  async handle(): Promise<HandlerResult> {
    return {
      consumer_key: "test-drain-multi-retry",
      status: "retry",
      retry_at: new Date(Date.now() + 3600_000).toISOString(),
    };
  },
});



registerHandler({
  key: "test-drain-retry-no-backoff",
  naOrgParada: "roda",
  events: ["test.drain_retry_no_backoff"],
  async handle(): Promise<HandlerResult> {
    return { consumer_key: "test-drain-retry-no-backoff", status: "retry" };
  },
});

describe("drainEventLog — cron generic event_log driver (migration 0037)", () => {
  let idOk: string;
  let idError: string;
  let idDead: string;
  let idRetry: string;
  let idInHandler: string;
  let idFuture: string;
  let idMulti: string;
  let idRetryInBackoff: string;

  beforeAll(() => {
    seedGov();
    idOk = emitDrainCase("ok");
    idError = emitDrainCase("error");
    idDead = emitDrainCase("error");
    idRetry = emitDrainCase("retry");
    idInHandler = emitDrainCase("ok", "test.no_handler");
    idFuture = emitDrainCase("ok");
    idMulti = emitDrainCase("n/a", "test.drain_multi");
    idRetryInBackoff = emitDrainCase("n/a", "test.drain_retry_no_backoff");


    sql(`update public.event_log set attempts = 4 where id = '${idDead}';`);

    sql(`update public.event_log set next_attempt_at = now() + interval '1 hour' where id = '${idFuture}';`);
  });

  it("processes the batch and returns a summary consistent with the final states", async () => {
    const summary = await drainEventLog(fakeAdminClient(), { limit: 50 });



    expect(summary.scanned).toBe(6);
    expect(summary.done).toBe(1);
    expect(summary.retried).toBe(3);
    expect(summary.failed).toBe(1);
    expect(summary.dead).toBe(1);
  });

  it("case 1 — mode=ok: status='done', consumed_by contains the key", () => {
    const row = rowState(idOk);
    expect(row.status).toBe("done");
    expect(row.consumed_by).toContain("test-drain-handler");
  });

  it("case 2 — mode=error: status='pending', attempts=1, next_attempt_at in the future (backoff)", () => {
    const row = rowState(idError);
    expect(row.status).toBe("pending");
    expect(row.attempts).toBe(1);
    expect(row.last_error).toContain("boom");
    expect(row.next_attempt_at).not.toBeNull();
    expect(new Date(row.next_attempt_at!).getTime()).toBeGreaterThan(Date.now());
  });

  it("case 3 — mode=error with attempts=4 pre-set: status='dead', last_error='...boom'", () => {
    const row = rowState(idDead);
    expect(row.status).toBe("dead");
    expect(row.attempts).toBe(5);
    expect(row.last_error).toContain("boom");
  });

  it("case 4 — mode=retry: status='pending', attempts UNCHANGED (0), next_attempt_at ≈ +1h", () => {
    const row = rowState(idRetry);
    expect(row.status).toBe("pending");
    expect(row.attempts).toBe(0);
    expect(row.next_attempt_at).not.toBeNull();
    const deltaMs = new Date(row.next_attempt_at!).getTime() - Date.now();
    expect(deltaMs).toBeGreaterThan(55 * 60_000);
    expect(deltaMs).toBeLessThan(65 * 60_000);
  });

  it("case 5 — type event WITHOUT registered handler: not touched (follows 'pending')", () => {
    const row = rowState(idInHandler);
    expect(row.status).toBe("pending");
    expect(row.consumed_by).toEqual([]);
    expect(calls).not.toContain(idInHandler);
  });

  it("case 6 — next_attempt_at in the future: not processed at this tick", () => {
    const row = rowState(idFuture);
    expect(row.status).toBe("pending");
    expect(row.consumed_by).toEqual([]);
    expect(calls).not.toContain(idFuture);
  });

  it("case 7 — two handlers on the same tick (one error, one retry): retry wins but preserves last_error of the error, not counting attempt", () => {
    const row = rowState(idMulti);
    expect(row.status).toBe("pending");
    expect(row.attempts).toBe(0);
    expect(row.last_error).toContain("test-drain-multi-err");
    expect(row.last_error).toContain("multi-boom");
    expect(row.next_attempt_at).not.toBeNull();
    const deltaMs = new Date(row.next_attempt_at!).getTime() - Date.now();
    expect(deltaMs).toBeGreaterThan(55 * 60_000);
    expect(deltaMs).toBeLessThan(65 * 60_000);
  });

  it("case 8 — retry without retry_at: applies backoff (not busy-loopa), attempts unchanged", () => {
    const row = rowState(idRetryInBackoff);
    expect(row.status).toBe("pending");
    expect(row.attempts).toBe(0);
    expect(row.next_attempt_at).not.toBeNull();
    expect(new Date(row.next_attempt_at!).getTime()).toBeGreaterThan(Date.now());
  });

  it("case 9 — event stuck in `processing` for more than 10 minutes returns to `pending`", async () => {
    const preso = emitDrainCase("ok");
    sql(`
      alter table public.event_log disable trigger trg_event_log_touch;
      update public.event_log
         set status = 'processing', updated_at = now() - interval '30 minutes'
       where id = '${preso}';
      alter table public.event_log enable trigger trg_event_log_touch;
    `);

    await drainEventLog(fakeAdminClient(), { limit: 50 });

    const row = rowState(preso);


    expect(row.status, "o órfão não voltou para a fila").toBe("done");
  });

  it("case 10 — CONTROL: `processing` RECENT is not claimed", async () => {
    const inCourse = emitDrainCase("ok");

    sql(`
      update public.event_log
         set status = 'processing'
       where id = '${inCourse}';
    `);

    await drainEventLog(fakeAdminClient(), { limit: 50 });

    expect(rowState(inCourse).status, "reclamou um evento que estava em curso").toBe("processing");
  });

  it.each(["retry", "error"] as const)("late claim respects the %s written by the other drain", async (modeLocal) => {
    const type = `test.drain_concorrente_${modeLocal}`;
    const key = `test-drain-concorrente-${modeLocal}`;
    const retryAt = new Date(Date.now() + 60 * 60_000).toISOString();
    let executions = 0;
    registerHandler({
      key: key,
      naOrgParada: "roda",
      events: [type],
      async handle() {
        executions += 1;
        return { consumer_key: key, status: modeLocal, retry_at: retryAt, detail: "falha transitória" };
      },
    });
    const id = emitDrainCase("n/a", type);
    let stateAfterFirst: ReturnType<typeof rowState> | undefined;
    const late = fakeAdminClient(async () => {
      await drainEventLog(fakeAdminClient(), { limit: 50 });
      stateAfterFirst = rowState(id);
    });

    await drainEventLog(late, { limit: 50 });

    expect(stateAfterFirst?.status).toBe("pending");
    expect(stateAfterFirst?.attempts).toBe(modeLocal === "error" ? 1 : 0);
    expect(new Date(stateAfterFirst!.next_attempt_at!).getTime()).toBeGreaterThan(Date.now());
    expect(executions, "o segundo dreno ignorou o prazo futuro gravado pelo primeiro").toBe(1);
    expect(rowState(id), "o claim recusado não deve reescrever o adiamento").toEqual(stateAfterFirst);
  });

  it("SQL facade preserves milliseconds and UTC on deadline boundary", async () => {


    const id = emitDrainCase("ok");
    const deadline = "2100-03-18T11:00:00.987Z";
    sql(`update public.event_log set next_attempt_at = '${deadline}' where id = '${id}';`);
    const inLimit = (limit: string) => fakeAdminClient()
      .from("event_log")
      .select("id")
      .eq("id", id)
      .or(`next_attempt_at.is.null,next_attempt_at.lte.${limit}`);

    const before = await inLimit("2100-03-18T11:00:00.986Z");
    expect(before.error).toBeNull();
    expect(before.data).toEqual([]);
    const exact = await inLimit(deadline);
    expect(exact.error).toBeNull();
    expect(exact.data).toEqual([{ id }]);
  });
});
