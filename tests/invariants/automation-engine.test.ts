import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { AUTOMATION_CONSUMER_KEY, runAutomationForEvent } from "@/lib/automation/engine";
import { registerAction } from "@/lib/automation/actions";
import type { EventRow } from "@/lib/event-log/dispatcher";
import { GOV_CONTACT_2, GOV_CONTACT_3, GOV_LEAD, GOV_ORG, GOV_PIPELINE, GOV_STAGE, seedGov, sql, lastLine } from "./gov-helpers";

function sqlString(v: string): string {
  return `'${v.replace(/'/g, "''")}'`;
}

function sqlLiteral(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (typeof v === "number") return String(v);
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "object") return `${sqlString(JSON.stringify(v))}::jsonb`;
  return sqlString(String(v));
}

type QResult = { data: unknown; error: { message: string } | null };

class FakeQuery implements PromiseLike<QResult> {
  private mode: "select" | "insert" | "update" = "select";
  private selectCols = "*";
  private selectAfterMutation = false;
  private mutationData: Record<string, unknown> | null = null;
  private insertOpts: { onConflict?: string; ignoreDuplicates?: boolean } | null = null;
  private filters: Array<{ col: string; val: unknown }> = [];
  private orderCol?: string;
  private orderAsc = true;
  private limitN?: number;

  constructor(private table: string) {}

  select(cols: string): this {
    if (this.mode !== "select") {
      this.selectAfterMutation = true;
      this.selectCols = cols;
      return this;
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

  upsert(date: Record<string, unknown>, opts?: { onConflict?: string; ignoreDuplicates?: boolean }): this {
    this.mode = "insert";
    this.mutationData = date;
    this.insertOpts = { ignoreDuplicates: true, ...opts };
    return this;
  }

  update(date: Record<string, unknown>): this {
    this.mode = "update";
    this.mutationData = date;
    return this;
  }

  eq(col: string, val: unknown): this {
    this.filters.push({ col, val });
    return this;
  }

  order(col: string, opts: { ascending: boolean }): this {
    this.orderCol = col;
    this.orderAsc = opts.ascending;
    return this;
  }

  limit(n: number): this {
    if (this.mode !== "select") throw new Error("limit() só é usado em select neste harness");
    this.limitN = n;
    return this;
  }

  async maybeSingle(): Promise<QResult> {
    const { data: date, error } = await this.execute();
    if (error) return { data: null, error };
    const rows = (date as unknown[] | null) ?? [];
    return { data: rows[0] ?? null, error: null };
  }

  private where(): string {
    return this.filters.length
      ? ` where ${this.filters.map((f) => `${f.col} = ${sqlLiteral(f.val)}`).join(" and ")}`
      : "";
  }

  private toSql(): string {
    if (this.mode === "select") {
      let q = `select ${this.selectCols} from public.${this.table}${this.where()}`;
      if (this.orderCol) q += ` order by ${this.orderCol} ${this.orderAsc ? "asc" : "desc"}`;
      if (this.limitN !== undefined) q += ` limit ${this.limitN}`;
      return q;
    }
    if (this.mode === "insert") {
      const cols = Object.keys(this.mutationData!);
      const vals = cols.map((c) => sqlLiteral(this.mutationData![c]));
      const body = `insert into public.${this.table} (${cols.join(", ")}) values (${vals.join(", ")})`;


      const opts = this.insertOpts;
      return opts?.ignoreDuplicates && opts.onConflict
        ? `${body} on conflict (${opts.onConflict}) do nothing`
        : body;
    }
    const setClauses = Object.entries(this.mutationData!)
      .map(([k, v]) => `${k} = ${sqlLiteral(v)}`)
      .join(", ");
    return `update public.${this.table} set ${setClauses}${this.where()}`;
  }

  private async execute(): Promise<QResult> {
    try {
      const needsRows = this.mode === "select" || this.selectAfterMutation;
      if (needsRows) {
        const inner = this.toSql();
        const wrapped =
          this.mode === "select"
            ? `select coalesce(json_agg(t), '[]') from (${inner}) t;`
            : `with w as (${inner} returning ${this.selectCols}) select coalesce(json_agg(w), '[]') from w;`;
        const out = sql(wrapped);
        return { data: JSON.parse(out || "[]"), error: null };
      }
      sql(`${this.toSql()};`);
      return { data: null, error: null };
    } catch (err) {
      return { data: null, error: { message: (err as Error).message } };
    }
  }

  then<TResult1 = QResult, TResult2 = never>(
    onfulfilled?: ((value: QResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }
}

function fakeAdminClient(): SupabaseClient {
  return { from: (table: string) => new FakeQuery(table) } as unknown as SupabaseClient;
}

function emitRealEvent(eventType: string, entityKind: string, entityId: string, org = GOV_ORG): string {
  const out = sql(
    `select public.emit_event(${sqlString(eventType)}, ${sqlString(entityKind)}, ${sqlString(entityId)}, '{}'::jsonb, '{}'::jsonb, ${sqlString(org)});`,
  );
  return lastLine(out);
}

function baseRow(overrides: Partial<EventRow> & Pick<EventRow, "id" | "event_type" | "entity_kind">): EventRow {
  return {
    organization_id: GOV_ORG,
    entity_id: null,
    payload: {},
    metadata: {},
    consumed_by: [],
    attempts: 0,
    ...overrides,
  };
}

function runsCount(): number {
  return Number(lastLine(sql(`select count(*) from public.automation_rule_runs;`)));
}

function runsForRule(
  ruleId: string,
): Array<{ status: string; contact_id: string | null; actions_result: Array<{ type: string; status: string; error?: string }> }> {
  const out = sql(
    `select coalesce(json_agg(t), '[]') from (select status, contact_id, actions_result from public.automation_rule_runs where rule_id = ${sqlString(ruleId)} order by created_at) t;`,
  );
  return JSON.parse(out || "[]");
}

function ruleState(ruleId: string): { run_count: number; last_run_at: string | null } {
  const out = sql(
    `select coalesce(json_agg(t), '[]') from (select run_count, last_run_at from public.automation_rules where id = ${sqlString(ruleId)}) t;`,
  );
  const rows = JSON.parse(out || "[]");
  if (!rows.length) throw new Error(`automation_rules row ${ruleId} not found`);
  return rows[0];
}



const ORG_2 = "dddddddd-0000-4000-8000-000000000001";
const R_1 = "dddddddd-1111-4000-8000-000000000001";
const R_2 = "dddddddd-1111-4000-8000-000000000002";
const R_3 = "dddddddd-1111-4000-8000-000000000003";
const R_4 = "dddddddd-1111-4000-8000-000000000004";
const R_5 = "dddddddd-1111-4000-8000-000000000005";
const R_6 = "dddddddd-1111-4000-8000-000000000006";

const R_7 = "dddddddd-1111-4000-8000-000000000007";
const TITULO_OF_LIMIT = "Lead do limite por contato";
const LEAD_LIMIT = "dddddddd-6666-4000-8000-000000000001";
const LEAD_LIMIT_B = "dddddddd-6666-4000-8000-000000000002";

let fakeOkCalls = 0;

let limitCalls = 0;
registerAction({
  type: "fake_ok_uma_vez",
  async execute() {
    limitCalls += 1;
    return { type: "fake_ok_uma_vez", status: "success" };
  },
});
registerAction({
  type: "fake_ok",
  async execute() {
    fakeOkCalls += 1;
    return { type: "fake_ok", status: "success" };
  },
});
registerAction({
  type: "fake_fail",
  async execute() {
    return { type: "fake_fail", status: "failed", error: "boom" };
  },
});
registerAction({
  type: "fake_postpone",
  async postponeUntil() {
    return new Date(Date.now() + 3600_000).toISOString();
  },
  async execute() {
    return { type: "fake_postpone", status: "success" };
  },
});

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG_2}', 'gov-inv-t8', 'Gov Invariant Org 2 (Task 8)', 'Gov Inv T8')
      on conflict do nothing;
    insert into public.automation_rules (id, organization_id, name, trigger_event, conditions, actions, is_active)
      values
        ('${R_1}', '${GOV_ORG}', 'R1', 'lead.created', '[]'::jsonb,
          '[{"type":"fake_ok"},{"type":"fake_fail"},{"type":"fake_ok"}]'::jsonb, true),
        ('${R_2}', '${GOV_ORG}', 'R2', 'lead.created',
          '[{"field":"lead.title","op":"eq","value":"NUNCA"}]'::jsonb,
          '[{"type":"fake_ok"}]'::jsonb, true),
        ('${R_3}', '${GOV_ORG}', 'R3', 'lead.created', '[]'::jsonb,
          '[{"type":"fake_ok"}]'::jsonb, false),
        ('${R_4}', '${ORG_2}', 'R4', 'lead.created', '[]'::jsonb,
          '[{"type":"fake_ok"}]'::jsonb, true),
        ('${R_5}', '${GOV_ORG}', 'R5', 'lead.stage_changed', '[]'::jsonb,
          '[{"type":"fake_postpone"},{"type":"fake_ok"}]'::jsonb, true),
        ('${R_6}', '${GOV_ORG}', 'R6', 'lead.tag_added', '[]'::jsonb,
          '[{"type":"nope"}]'::jsonb, true)
      on conflict do nothing;
    -- #2974 — R7 roda no MÁXIMO uma vez por contato. A condição de título a
    -- isola dos outros casos (o lead criado aqui carrega contato; os demais não).
    insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title, contact_id)
      values
        ('${LEAD_LIMIT}', '${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', '${TITULO_OF_LIMIT}', '${GOV_CONTACT_2}'),
        ('${LEAD_LIMIT_B}', '${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', '${TITULO_OF_LIMIT}', '${GOV_CONTACT_3}')
      on conflict do nothing;
    insert into public.automation_rules (id, organization_id, name, trigger_event, conditions, actions, is_active, trigger_config)
      values ('${R_7}', '${GOV_ORG}', 'R7 (uma vez por contato)', 'lead.created',
        '[{"field":"lead.title","op":"eq","value":"${TITULO_OF_LIMIT}"}]'::jsonb,
        '[{"type":"fake_ok_uma_vez"}]'::jsonb, true,
        '{"uma_vez_por_contato":true}'::jsonb)
      on conflict do nothing;
  `);
});

describe("runAutomationForEvent — rules engine (Task 8)", () => {
  it("executes R1's actions in order (error in the middle does not abort), skips R2/R3/R4", async () => {
    const eventId = emitRealEvent("lead.created", "crm_lead", GOV_LEAD);
    const row = baseRow({ id: eventId, event_type: "lead.created", entity_kind: "crm_lead", entity_id: GOV_LEAD });

    const result = await runAutomationForEvent(fakeAdminClient(), row);
    expect(result).toEqual({ consumer_key: AUTOMATION_CONSUMER_KEY, status: "ok" });

    const r1Runs = runsForRule(R_1);
    expect(r1Runs.length).toBe(1);
    expect(r1Runs[0]!.status).toBe("partial");
    expect(r1Runs[0]!.actions_result.map((a) => a.status)).toEqual(["success", "failed", "success"]);

    expect(runsForRule(R_2).length).toBe(0);
    expect(runsForRule(R_3).length).toBe(0);
    expect(runsForRule(R_4).length).toBe(0);

    const r1State = ruleState(R_1);
    expect(r1State.run_count).toBe(1);
    expect(r1State.last_run_at).not.toBeNull();
  });

  it("anti-loop: metadata.caused_by_rule skips event without recording runs", async () => {
    const before = runsCount();
    const row = baseRow({
      id: "00000000-0000-4000-8000-000000000001",
      event_type: "lead.created",
      entity_kind: "crm_lead",
      entity_id: GOV_LEAD,
      metadata: { caused_by_rule: R_1 },
    });

    const result = await runAutomationForEvent(fakeAdminClient(), row);
    expect(result).toEqual({ consumer_key: AUTOMATION_CONSUMER_KEY, status: "skipped", detail: "caused_by_rule" });
    expect(runsCount()).toBe(before);
  });

  it("anti-loop: metadata.request_id prefixed 'rule:' also skips (Task 9 mechanism)", async () => {
    const before = runsCount();
    const row = baseRow({
      id: "00000000-0000-4000-8000-000000000002",
      event_type: "lead.created",
      entity_kind: "crm_lead",
      entity_id: GOV_LEAD,
      metadata: { request_id: `rule:${R_1}` },
    });

    const result = await runAutomationForEvent(fakeAdminClient(), row);
    expect(result).toEqual({ consumer_key: AUTOMATION_CONSUMER_KEY, status: "skipped", detail: "caused_by_rule" });
    expect(runsCount()).toBe(before);
  });

  it("postpone: postpones the entire event BEFORE any action (all-or-nothing), and the wait BECOMES a 'postponed' run", async () => {
    const okBefore = fakeOkCalls;
    const beforeLocal = runsForRule(R_5).length;
    const eventId = emitRealEvent("lead.stage_changed", "crm_lead", GOV_LEAD);
    const row = baseRow({
      id: eventId,
      event_type: "lead.stage_changed",
      entity_kind: "crm_lead",
      entity_id: GOV_LEAD,
    });

    const result = await runAutomationForEvent(fakeAdminClient(), row);
    expect(result.consumer_key).toBe(AUTOMATION_CONSUMER_KEY);
    expect(result.status).toBe("retry");
    expect(result.retry_at).toBeDefined();
    const deltaMs = new Date(result.retry_at!).getTime() - Date.now();
    expect(deltaMs).toBeGreaterThan(55 * 60_000);
    expect(deltaMs).toBeLessThan(65 * 60_000);


    expect(fakeOkCalls).toBe(okBefore);


    const runs = runsForRule(R_5);
    expect(runs.length).toBe(beforeLocal + 1);
    expect(runs[runs.length - 1]!.status).toBe("adiado");
  });

  it("unknown type action: run registered with status='failed', other actions would follow", async () => {
    const eventId = emitRealEvent("lead.tag_added", "crm_lead", GOV_LEAD);
    const row = baseRow({ id: eventId, event_type: "lead.tag_added", entity_kind: "crm_lead", entity_id: GOV_LEAD });

    const result = await runAutomationForEvent(fakeAdminClient(), row);
    expect(result).toEqual({ consumer_key: AUTOMATION_CONSUMER_KEY, status: "ok" });

    const runs = runsForRule(R_6);
    expect(runs.length).toBe(1);
    expect(runs[0]!.status).toBe("failed");
    expect(runs[0]!.actions_result).toEqual([{ type: "nope", status: "failed", error: "unknown_action" }]);
  });

  it("entity_kind mismatch (legacy trigger fn_emit_event_on_lead_change, entity_kind='lead'): skip, zero runs", async () => {
    const before = runsCount();
    const eventId = emitRealEvent("lead.created", "lead", GOV_LEAD);
    const row = baseRow({ id: eventId, event_type: "lead.created", entity_kind: "lead", entity_id: GOV_LEAD });

    const result = await runAutomationForEvent(fakeAdminClient(), row);
    expect(result).toEqual({ consumer_key: AUTOMATION_CONSUMER_KEY, status: "skipped", detail: "entity_kind_mismatch" });
    expect(runsCount()).toBe(before);
  });

  it("⭐ the same contact turns R7 once; the second pass is registered with the reason and does not execute", async () => {
    const okBeforeLocal = limitCalls;
    const event = emitRealEvent("lead.created", "crm_lead", LEAD_LIMIT);
    const first = await runAutomationForEvent(
      fakeAdminClient(),
      baseRow({ id: event, event_type: "lead.created", entity_kind: "crm_lead", entity_id: LEAD_LIMIT }),
    );
    expect(first.status).toBe("ok");
    expect(limitCalls, "a primeira mensagem do contato não executou R7").toBe(okBeforeLocal + 1);

    const afterOfFirst = runsForRule(R_7);
    expect(afterOfFirst.length).toBe(1);
    expect(afterOfFirst[0]!.contact_id).toBe(GOV_CONTACT_2);
    expect(afterOfFirst[0]!.status).toBe("success");

    const eventB = emitRealEvent("lead.created", "crm_lead", LEAD_LIMIT);
    const second = await runAutomationForEvent(
      fakeAdminClient(),
      baseRow({ id: eventB, event_type: "lead.created", entity_kind: "crm_lead", entity_id: LEAD_LIMIT }),
    );

    expect(second.status).toBe("ok");
    expect(limitCalls, "a segunda mensagem do mesmo contato executou a ação").toBe(okBeforeLocal + 1);

    const runs = runsForRule(R_7);
    expect(runs.length).toBe(2);
    const lock = runs[1]!;
    expect(lock.contact_id).toBe(GOV_CONTACT_2);
    expect(lock.status).toBe("failed");
    expect(lock.actions_result).toEqual([
      { type: "fake_ok_uma_vez", status: "skipped", error: "uma_vez_por_contato" },
    ]);
  });

  it("⭐ a DIFFERENT contact keeps running — the limit is per contact, not the rule", async () => {
    const okBeforeLocal = limitCalls;
    const eventId = emitRealEvent("lead.created", "crm_lead", LEAD_LIMIT_B);
    const result = await runAutomationForEvent(
      fakeAdminClient(),
      baseRow({ id: eventId, event_type: "lead.created", entity_kind: "crm_lead", entity_id: LEAD_LIMIT_B }),
    );

    expect(result.status).toBe("ok");
    expect(limitCalls, "o contato B não executou R7").toBe(okBeforeLocal + 1);

    const runs = runsForRule(R_7);
    const last = runs[runs.length - 1]!;
    expect(last.contact_id).toBe(GOV_CONTACT_3);
    expect(last.status).toBe("success");
  });

  it("⭐ the key reservation (rule, contact) is unique in the bank: the second attempt does not save", () => {


    const reserve = () =>
      Number(
        lastLine(
          sql(`
            with w as (
              insert into public.automation_rule_contact_claims (organization_id, rule_id, contact_id)
              values (${sqlString(GOV_ORG)}, ${sqlString(R_1)}, ${sqlString(GOV_CONTACT_2)})
              on conflict (organization_id, rule_id, contact_id) do nothing
              returning id
            ) select count(*) from w;
          `),
        ),
      );

    expect(reserve(), "a primeira reserva não gravou a chave").toBe(1);
    expect(reserve(), "a segunda reserva da MESMA chave gravou — não há árbitro").toBe(0);
    expect(
      Number(
        lastLine(
          sql(
            `select count(*) from public.automation_rule_contact_claims where rule_id = ${sqlString(R_1)};`,
          ),
        ),
      ),
      "a chave existe mais de uma vez para a mesma (regra, contato)",
    ).toBe(1);
  });
});
