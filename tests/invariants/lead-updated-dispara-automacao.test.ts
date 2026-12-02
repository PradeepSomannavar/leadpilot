import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeAdmin() }));

import { updateLeadHandler } from "@/app/api/v1/leads/_handler";
import { registerAction } from "@/lib/automation/actions";
import { AUTOMATION_CONSUMER_KEY } from "@/lib/automation/engine";
import { ensureHandlersRegistered } from "@/lib/event-log/register-handlers";
import { drainEventLog } from "@/lib/event-log/drain";
import { getRegisteredHandlers } from "@/lib/event-log/dispatcher";
import { ENTIDADE_ESPERADA_POR_GATILHO } from "@/lib/schemas/webhooks";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { sql, lastLine } from "./gov-helpers";



const ORG = "a1749000-0000-4000-8000-000000000001";
const PIPELINE = "a1749000-5555-4000-8000-000000000001";
const STAGE = "a1749000-5555-4000-8000-000000000002";
const CONTACT = "a1749000-3333-4000-8000-000000000001";
const LEAD = "a1749000-6666-4000-8000-000000000001";
const RULE = "a1749000-1111-4000-8000-000000000001";
const RULEOTHERCAMPO = "a1749000-1111-4000-8000-000000000002";


let actionsExecuted = 0;

registerAction({
  type: "fake_ok_1749",
  async execute() {
    actionsExecuted += 1;
    return { type: "fake_ok_1749", status: "success" };
  },
});

function sqlString(v: string): string {
  return `'${v.replace(/'/g, "''")}'`;
}

function sqlLiteral(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (typeof v === "number") return String(v);
  if (typeof v === "boolean") return v ? "true" : "false";
  if (Array.isArray(v)) {

    if (v.some((x) => x !== null && typeof x === "object")) return `${sqlString(JSON.stringify(v))}::jsonb`;
    return `ARRAY[${v.map((x) => sqlString(String(x))).join(",")}]::text[]`;
  }
  if (typeof v === "object") return `${sqlString(JSON.stringify(v))}::jsonb`;
  return sqlString(String(v));
}

type QResult = { data: unknown; error: { message: string } | null };

type FilterOp = "eq" | "neq" | "in" | "gt" | "gte" | "lt" | "lte" | "or";
interface Filter {
  op: FilterOp;
  col?: string;
  val?: unknown;
  raw?: string;
}


class FakeQuery implements PromiseLike<QResult> {
  private mode: "select" | "insert" | "update" | null = null;
  private selectCols = "*";
  private selectAfterMutation = false;
  private mutationData: Record<string, unknown> | null = null;
  private insertOpts: { onConflict?: string; ignoreDuplicates?: boolean } | null = null;
  private filters: Filter[] = [];
  private orderCol?: string;
  private orderAsc = true;
  private limitN?: number;

  constructor(private table: string) {}

  select(cols: string): this {
    if (this.mode === "insert" || this.mode === "update") {
      this.selectAfterMutation = true;
    } else {
      this.mode = "select";
    }
    this.selectCols = cols;
    return this;
  }

  insert(date: Record<string, unknown>, opts?: { onConflict?: string; ignoreDuplicates?: boolean }): this {
    this.mode = "insert";
    this.mutationData = date;
    this.insertOpts = opts ?? null;
    return this;
  }

  update(date: Record<string, unknown>): this {
    this.mode = "update";
    this.mutationData = date;
    return this;
  }

  eq(col: string, val: unknown): this {
    this.filters.push({ op: "eq", col, val });
    return this;
  }

  neq(col: string, val: unknown): this {
    this.filters.push({ op: "neq", col, val });
    return this;
  }

  in(col: string, val: unknown[]): this {
    this.filters.push({ op: "in", col, val });
    return this;
  }

  gt(col: string, val: unknown): this {
    this.filters.push({ op: "gt", col, val });
    return this;
  }

  gte(col: string, val: unknown): this {
    this.filters.push({ op: "gte", col, val });
    return this;
  }

  lt(col: string, val: unknown): this {
    this.filters.push({ op: "lt", col, val });
    return this;
  }

  lte(col: string, val: unknown): this {
    this.filters.push({ op: "lte", col, val });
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

  async maybeSingle(): Promise<{ data: Record<string, unknown> | null; error: { message: string } | null }> {
    const { data: date, error } = await this.execute();
    if (error) return { data: null, error };
    const rows = (date as Array<Record<string, unknown>>) ?? [];
    return { data: rows[0] ?? null, error: null };
  }

  private where(prefix = ""): string {
    if (!this.filters.length) return "";
    const clausulas = this.filters.map((f) => {
      if (f.op === "eq") return `${prefix}${f.col} = ${sqlLiteral(f.val)}`;
      if (f.op === "neq") return `${prefix}${f.col} <> ${sqlLiteral(f.val)}`;
      if (f.op === "gt") return `${prefix}${f.col} > ${sqlLiteral(f.val)}`;
      if (f.op === "gte") return `${prefix}${f.col} >= ${sqlLiteral(f.val)}`;
      if (f.op === "lt") return `${prefix}${f.col} < ${sqlLiteral(f.val)}`;
      if (f.op === "lte") return `${prefix}${f.col} <= ${sqlLiteral(f.val)}`;
      if (f.op === "in")
        return `${prefix}${f.col} in (${(f.val as unknown[]).map(sqlLiteral).join(", ")})`;


      const parts = (f.raw ?? "").split(",").map((p) => {
        const [col, type, ...rest] = p.split(".");
        const arg = rest.join(".");
        if (type === "is" && arg === "null") return `${prefix}${col} is null`;
        if (type === "eq") return `${prefix}${col} = ${sqlLiteral(arg)}`;
        if (type === "lte") return `${prefix}${col} <= ${sqlLiteral(arg)}`;
        throw new Error(`fakeAdmin: cláusula .or() não suportada: ${p}`);
      });
      return `(${parts.join(" or ")})`;
    });
    return ` where ${clausulas.join(" and ")}`;
  }

  private montarSql(): string {
    if (this.mode === "select") {
      let q = `select ${this.selectCols} from public.${this.table}${this.where()}`;
      if (this.orderCol) q += ` order by ${this.orderCol} ${this.orderAsc ? "asc" : "desc"}`;
      if (this.limitN !== undefined) q += ` limit ${this.limitN}`;
      return q;
    }
    if (this.mode === "insert") {
      const entries = Object.entries(this.mutationData!).filter(([, v]) => v !== undefined);
      const q = `insert into public.${this.table} (${entries.map(([k]) => k).join(", ")}) values (${entries
        .map(([, v]) => sqlLiteral(v))
        .join(", ")})${
        this.insertOpts?.ignoreDuplicates && this.insertOpts.onConflict
          ? ` on conflict (${this.insertOpts.onConflict}) do nothing`
          : ""
      }`;
      return q;
    }
    if (this.mode === "update") {
      const sets = Object.entries(this.mutationData!)
        .map(([k, v]) => `${k} = ${sqlLiteral(v)}`)
        .join(", ");
      return `update public.${this.table} set ${sets}${this.where()}`;
    }
    throw new Error("fakeAdmin: nenhum modo definido");
  }

  private async execute(): Promise<QResult> {
    try {
      const needsRows = this.mode === "select" || this.selectAfterMutation;
      const inner = this.montarSql();
      if (!needsRows) {
        sql(`${inner};`);
        return { data: null, error: null };
      }
      const returning = this.selectAfterMutation && this.mode !== "select";
      const envolto = returning
        ? `with w as (${inner} returning ${this.selectCols}) select coalesce(json_agg(w), '[]') from w;`
        : `select coalesce(json_agg(t), '[]') from (${inner}) t;`;


      return { data: JSON.parse(sql(envolto) || "[]"), error: null };
    } catch (err) {
      return { data: null, error: { message: (err as Error).message } };
    }
  }

  then<T_1 = QResult, T_2 = never>(
    onfulfilled?: ((value: QResult) => T_1 | PromiseLike<T_1>) | null,
    onrejected?: ((reason: unknown) => T_2 | PromiseLike<T_2>) | null,
  ): PromiseLike<T_1 | T_2> {
    return this.execute().then(onfulfilled, onrejected);
  }
}

function fakeAdmin(): SupabaseClient {
  return {
    from: (table: string) => new FakeQuery(table),
    auth: { getUser: async () => ({ data: { user: null }, error: null }) },
    rpc: (name: string, params: Record<string, unknown>): Promise<QResult> => {
      return (async () => {
        if (name !== "emit_event") throw new Error(`fakeAdmin: rpc não suportada: ${name}`);
        const p = params as Record<string, string | null>;
        try {
          sql(
            `select public.emit_event(${sqlString(p.p_event_type!)}, ${sqlString(
              p.p_entity_kind!,
            )}, ${p.p_entity_id ? sqlString(p.p_entity_id) : "null"}, ${sqlString(
              JSON.stringify(p.p_payload),
            )}::jsonb, ${sqlString(JSON.stringify(p.p_metadata))}::jsonb, ${sqlString(
              p.p_organization_id!,
            )});`,
          );
          return { data: null, error: null };
        } catch (err) {
          return { data: null, error: { message: (err as Error).message } };
        }
      })();
    },
  } as unknown as SupabaseClient;
}

const ctx: HandlerCtx = {
  organization_id: ORG,


  actor: { type: "user", id: "00000000-0000-4000-8000-000000000174" },
  requestId: "inv-1749-request",
};

function stateOfEvent(id: string): {
  status: string;
  consumed_by: string[];
  payload: Record<string, unknown>;
} {
  const out = sql(
    `select coalesce(json_agg(t), '[]') from (
       select status, consumed_by, payload from public.event_log where id = ${sqlString(id)}
     ) t;`,
  );
  const rowsLocal = JSON.parse(out || "[]") as Array<{
    status: string;
    consumed_by: string[] | null;
    payload: Record<string, unknown>;
  }>;
  if (!rowsLocal.length) throw new Error(`event_log ${id} não existe`);
  const l = rowsLocal[0]!;
  return { status: l.status, consumed_by: l.consumed_by ?? [], payload: l.payload };
}

function executionsOfRule(rule: string): Array<{ status: string; event_id: string }> {
  const out = sql(
    `select coalesce(json_agg(t), '[]') from (
       select status, event_id from public.automation_rule_runs
        where rule_id = ${sqlString(rule)} order by created_at
     ) t;`,
  );
  return JSON.parse(out || "[]");
}

function lastEventLeadUpdated(): string {
  return lastLine(
    sql(
      `select id from public.event_log
        where event_type = 'lead.updated' and organization_id = ${sqlString(ORG)}
        order by created_at desc, id desc limit 1;`,
    ),
  );
}


async function drenar() {
  return drainEventLog(fakeAdmin(), {
    limit: 50,
    escopo: { organizationId: ORG, handlers: [AUTOMATION_CONSUMER_KEY] },
  });
}

beforeAll(() => {
  ensureHandlersRegistered();
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'inv-1749', 'Inv 1749 Org', 'Inv 1749')
      on conflict do nothing;
    insert into public.crm_pipelines (id, organization_id, name, slug)
      values ('${PIPELINE}', '${ORG}', 'Inv 1749', 'inv-1749')
      on conflict do nothing;
    insert into public.crm_stages (id, organization_id, pipeline_id, name, slug, position)
      values ('${STAGE}', '${ORG}', '${PIPELINE}', 'Novo', 'novo', 1000)
      on conflict do nothing;
    insert into public.contacts (id, organization_id, display_name)
      values ('${CONTACT}', '${ORG}', 'Contato Inv 1749')
      on conflict do nothing;
    insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title, contact_id)
      values ('${LEAD}', '${ORG}', '${PIPELINE}', '${STAGE}', 'Negócio Inv 1749', '${CONTACT}')
      on conflict do nothing;
    insert into public.automation_rules (id, organization_id, name, trigger_event, conditions, actions, is_active)
      values
        -- A regra do aceite da issue: dispara quando a DATA PREVISTA mudou.
        ('${RULE}', '${ORG}', 'Data prevista mudou', 'lead.updated',
          '[{"field":"event.fields","op":"campo_alterado","value":"expected_close_date"}]'::jsonb,
          '[{"type":"fake_ok_1749"}]'::jsonb, true),
        -- Irmã de controle: mesma forma, outro campo. Serve para provar que a
        -- condição olha o NOME, e não "se o negócio foi editado".
        ('${RULEOTHERCAMPO}', '${ORG}', 'Título mudou', 'lead.updated',
          '[{"field":"event.fields","op":"campo_alterado","value":"title"}]'::jsonb,
          '[{"type":"fake_ok_1749"}]'::jsonb, true)
      on conflict do nothing;
  `);
});

afterAll(() => {
  sql(`
    delete from public.automation_rule_runs where organization_id = ${sqlString(ORG)};
    delete from public.automation_rules where organization_id = ${sqlString(ORG)};
    delete from public.event_log where organization_id = ${sqlString(ORG)};
    delete from public.crm_leads where organization_id = ${sqlString(ORG)};
    delete from public.contacts where organization_id = ${sqlString(ORG)};
    delete from public.crm_stages where organization_id = ${sqlString(ORG)};
    delete from public.crm_pipelines where organization_id = ${sqlString(ORG)};
    delete from public.organizations where id = ${sqlString(ORG)};
  `);
});

describe("lead.updated is a real trigger (#1749)", () => {
  it("the business edition is born `pending` and the drain consumes it until the rule fires", async () => {


    await updateLeadHandler(fakeAdmin(), ctx, LEAD, { expected_close_date: "2027-03-15" });

    const event = lastEventLeadUpdated();
    expect(event).toBeTruthy();

    expect(
      stateOfEvent(event).status,
      "o lead.updated nasceu fora da fila — o tipo voltou para a lista de registro?",
    ).toBe("pending");


    const signed = getRegisteredHandlers().flatMap((h) => h.events);
    expect(signed, "o handler de automação não assina lead.updated").toContain("lead.updated");
    expect(ENTIDADE_ESPERADA_POR_GATILHO["lead.updated"]).toBe("crm_lead");

    const summary = await drenar();
    expect(summary.scanned, "o dreno não pegou o evento — ele não estava na fila").toBeGreaterThan(0);

    const after = stateOfEvent(event);
    expect(after.status, "o evento não foi drenado").toBe("done");
    expect(after.consumed_by).toContain(AUTOMATION_CONSUMER_KEY);


    const executions = executionsOfRule(RULE);
    expect(executions.length, "a regra do campo alterado não rodou").toBe(1);
    expect(executions[0]!.event_id).toBe(event);
    expect(executions[0]!.status).toBe("success");
    expect(executionsOfRule(RULEOTHERCAMPO).length, "a regra do OUTRO campo rodou").toBe(0);
  });

  it("changing ANOTHER field delivers the event and does NOT trigger the date rule", async () => {
    const before = executionsOfRule(RULE).length;
    const okBefore = actionsExecuted;

    await updateLeadHandler(fakeAdmin(), ctx, LEAD, { title: "Negócio Inv 1749 (renomeado)" });
    const event = lastEventLeadUpdated();
    expect(stateOfEvent(event).payload.fields).toEqual(["title"]);

    await drenar();

    expect(stateOfEvent(event).status).toBe("done");
    expect(executionsOfRule(RULE).length, "a regra da data disparou numa edição de título").toBe(before);

    expect(executionsOfRule(RULEOTHERCAMPO).length).toBe(1);
    expect(actionsExecuted, "a ação da regra de título não executou").toBe(okBefore + 1);
  });

  it("the event does not carry field VALUE — only the names (§9)", async () => {
    const TITULO = "Negócio Sigiloso 9137";
    await updateLeadHandler(fakeAdmin(), ctx, LEAD, {
      title: TITULO,
      value_cents: 9_876_543,
    });

    const { payload } = stateOfEvent(lastEventLeadUpdated());
    expect(payload.fields).toEqual(expect.arrayContaining(["title", "value_cents"]));



    const serializado = JSON.stringify(payload);
    expect(serializado, "o payload do evento carrega o TÍTULO (PII)").not.toContain("Sigiloso");
    expect(serializado, "o payload do evento carrega o VALOR do negócio").not.toContain("9876543");
    expect(serializado, "o payload do evento carrega o valor formatado").not.toContain("9.876");



    for (const field of payload.fields as string[]) {
      expect(field).toMatch(/^[a-z][a-z0-9_]*$/);
    }
  });

  it("saving without changing anything does not emit the event — no rules wake up", async () => {

    const count = () =>
      Number(
        lastLine(
          sql(
            `select count(*) from public.event_log
              where event_type = 'lead.updated' and organization_id = ${sqlString(ORG)};`,
          ),
        ),
      );
    const eventsBefore = count();
    const executionsBefore = executionsOfRule(RULE).length;

    await updateLeadHandler(fakeAdmin(), ctx, LEAD, { expected_close_date: "2027-03-15" });
    await drenar();

    expect(count(), "um PATCH sem mudança emitiu lead.updated").toBe(eventsBefore);
    expect(executionsOfRule(RULE).length).toBe(executionsBefore);
  });

  it("editing a rule does not trigger the rule again (anti-loop `rule:`)", async () => {
    const executionsBefore = executionsOfRule(RULE).length;

    await updateLeadHandler(fakeAdmin(), { ...ctx, requestId: `rule:${RULE}` }, LEAD, {
      expected_close_date: "2027-04-20",
    });
    const event = lastEventLeadUpdated();
    expect(stateOfEvent(event).payload.fields).toEqual(["expected_close_date"]);

    await drenar();

    expect(stateOfEvent(event).status, "o evento da regra ficou na fila").toBe("done");
    expect(executionsOfRule(RULE).length, "a edição da própria regra disparou a regra").toBe(executionsBefore);
  });

  it("type is not record: `fn_event_log_e_registro('lead.updated')` is false", () => {


    expect(lastLine(sql(`select public.fn_event_log_e_registro('lead.updated');`))).toBe("f");


    expect(lastLine(sql(`select public.fn_event_log_e_registro('lead.bulk_tagged');`))).toBe("t");
  });
});
