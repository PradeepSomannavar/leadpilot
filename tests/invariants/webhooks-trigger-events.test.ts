import { beforeAll, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { moveLeadHandler, updateLeadHandler } from "@/app/api/v1/leads/_handler";
import { patchContactHandler } from "@/app/api/v1/contacts/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { GOV_MANAGER, GOV_ORG, GOV_PIPELINE, GOV_STAGE, seedGov, sql } from "./gov-helpers";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeAdminClient() }));

function sqlString(v: string): string {
  return `'${v.replace(/'/g, "''")}'`;
}

function sqlLiteral(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (typeof v === "number") return String(v);
  if (typeof v === "boolean") return v ? "true" : "false";
  if (Array.isArray(v)) return `ARRAY[${v.map((x) => sqlString(String(x))).join(",")}]::text[]`;
  // jsonb (evidence, payload): sem isto o objeto viraria a string "[object Object]".
  if (typeof v === "object") return `${sqlString(JSON.stringify(v))}::jsonb`;
  return sqlString(String(v));
}

type QResult = { data: unknown; error: { message: string } | null };

/** Double mínimo de um PostgrestQueryBuilder — só os métodos que os handlers usam. */
class FakeQB {
  private mode: "select" | "update" = "select";
  private cols = "*";
  private selectAfterUpdate = "*";
  private updateData: Record<string, unknown> | null = null;
  private filters: string[] = [];

  constructor(private table: string) {}

  select(cols: string): this {
    if (this.mode === "update") {
      this.selectAfterUpdate = cols;
      return this;
    }
    this.cols = cols;
    return this;
  }

  async insert(data: Record<string, unknown>): Promise<QResult> {
    try {
      const cols = Object.keys(data);
      const vals = cols.map((c) => sqlLiteral(data[c]));
      sql(`insert into public.${this.table} (${cols.join(", ")}) values (${vals.join(", ")});`);
      return { data: null, error: null };
    } catch (err) {
      return { data: null, error: { message: (err as Error).message } };
    }
  }

  update(data: Record<string, unknown>): this {
    this.mode = "update";
    this.updateData = data;
    return this;
  }

  eq(col: string, val: unknown): this {
    this.filters.push(`${col} = ${sqlLiteral(val)}`);
    return this;
  }

  private where(): string {
    return this.filters.length ? ` where ${this.filters.join(" and ")}` : "";
  }

  async maybeSingle(): Promise<QResult> {
    try {
      let query: string;
      if (this.mode === "select") {
        query = `select coalesce(json_agg(t), '[]') from (select ${this.cols} from public.${this.table}${this.where()}) t;`;
      } else {
        const setClauses = Object.entries(this.updateData!)
          .map(([k, v]) => `${k} = ${sqlLiteral(v)}`)
          .join(", ");
        query = `with w as (update public.${this.table} set ${setClauses}${this.where()} returning ${this.selectAfterUpdate}) select coalesce(json_agg(w), '[]') from w;`;
      }
      const out = sql(query);
      const rows = JSON.parse(out || "[]") as Array<Record<string, unknown>>;
      return { data: rows[0] ?? null, error: null };
    } catch (err) {
      return { data: null, error: { message: (err as Error).message } };
    }
  }
}

interface EmitEventParams {
  p_event_type: string;
  p_entity_kind: string;
  p_entity_id: string | null;
  p_payload: unknown;
  p_metadata: unknown;
  p_organization_id: string;
}

function fakeAdminClient(): SupabaseClient {
  return {
    from: (table: string) => new FakeQB(table),
    rpc: (name: string, params: Record<string, unknown>): Promise<QResult> => {
      return (async () => {
        if (name === "fn_service_observe_command") {
          const raw = sql(`select public.fn_service_observe_command(${sqlLiteral(params.p_org)},${sqlLiteral(params.p_contact)})::text`);
          return { data: JSON.parse(raw || "null"), error: null };
        }
        if (name !== "emit_event") {
          throw new Error(`fakeAdminClient: unsupported rpc ${name}`);
        }
        const p = params as unknown as EmitEventParams;
        try {
          sql(
            `select public.emit_event(${sqlString(p.p_event_type)}, ${sqlString(p.p_entity_kind)}, ${
              p.p_entity_id ? sqlString(p.p_entity_id) : "null"
            }, ${sqlString(JSON.stringify(p.p_payload))}::jsonb, ${sqlString(
              JSON.stringify(p.p_metadata),
            )}::jsonb, ${sqlString(p.p_organization_id)});`,
          );
          return { data: null, error: null };
        } catch (err) {
          return { data: null, error: { message: (err as Error).message } };
        }
      })();
    },
  } as unknown as SupabaseClient;
}

function eventRows(eventType: string, entityKind: string, entityId: string): Array<{ payload: Record<string, unknown> }> {
  const out = sql(`
    select coalesce(json_agg(t), '[]') from (
      select payload from public.event_log
      where event_type = ${sqlString(eventType)}
        and entity_kind = ${sqlString(entityKind)}
        and entity_id = ${sqlString(entityId)}
      order by created_at
    ) t;
  `);
  return JSON.parse(out || "[]");
}

const ctx: HandlerCtx = {
  organization_id: GOV_ORG,
  actor: { type: "user", id: GOV_MANAGER },
  requestId: "test3-request-id",
};

const T3_STAGE_2 = "eeeeeeee-5555-4000-8000-000000000001";
const T3_LEAD = "eeeeeeee-6666-4000-8000-000000000001";
const T3_CONTACT = "eeeeeeee-3333-4000-8000-000000000001";

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.crm_stages (id, organization_id, pipeline_id, name, slug, position)
      values ('${T3_STAGE_2}', '${GOV_ORG}', '${GOV_PIPELINE}', 'T3 Stage 2', 't3-stage-2', 2000)
      on conflict do nothing;
    insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title)
      values ('${T3_LEAD}', '${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', 'Task 3 invariant lead')
      on conflict do nothing;
    insert into public.contacts (id, organization_id, display_name)
      values ('${T3_CONTACT}', '${GOV_ORG}', 'Task 3 invariant contact')
      on conflict do nothing;
  `);
});

describe("webhooks trigger events — emissões faltantes (Task 3)", () => {
  it("moveLeadHandler emite lead.stage_changed com pipeline_id/from_stage_id/to_stage_id", async () => {
    await moveLeadHandler(fakeAdminClient(), ctx, T3_LEAD, {
      to_stage_id: T3_STAGE_2,
      position_in_stage: 3000,
    });

    const rows = eventRows("lead.stage_changed", "crm_lead", T3_LEAD);
    expect(rows.length).toBe(1);
    expect(rows[0]!.payload.pipeline_id).toBe(GOV_PIPELINE);
    expect(rows[0]!.payload.from_stage_id).toBe(GOV_STAGE);
    expect(rows[0]!.payload.to_stage_id).toBe(T3_STAGE_2);

    const atividade = JSON.parse(
      sql(
        `select coalesce(json_agg(t), '[]') from (
           select organization_id, actor_kind, reason, source_module
             from public.crm_lead_activities
            where lead_id = ${sqlString(T3_LEAD)} and type = 'stage_changed'
         ) t;`,
      ) || "[]",
    ) as Array<Record<string, unknown>>;
    expect(atividade.length).toBe(1);
    expect(atividade[0]!.organization_id).toBe(GOV_ORG);
    expect(atividade[0]!.actor_kind).toBe("user");
    expect(atividade[0]!.source_module).toBe("crm");
    expect(String(atividade[0]!.reason)).toMatch(/^Movido de .+ para .+$/);
  });

  it("updateLeadHandler emite lead.tag_added só quando há tag NOVA", async () => {
    await updateLeadHandler(fakeAdminClient(), ctx, T3_LEAD, { tags: ["vip"] });

    const rows = eventRows("lead.tag_added", "crm_lead", T3_LEAD);
    expect(rows.length).toBe(1);
    expect(rows[0]!.payload.added_tags).toEqual(["vip"]);
    expect(rows[0]!.payload.tags).toEqual(["vip"]);

    // Reenvia a MESMA tag — nenhuma tag nova, nenhuma linha nova.
    await updateLeadHandler(fakeAdminClient(), ctx, T3_LEAD, { tags: ["vip"] });
    expect(eventRows("lead.tag_added", "crm_lead", T3_LEAD).length).toBe(1);
  });

  it("patchContactHandler emite contact.tag_added quando há tag NOVA", async () => {
    await patchContactHandler(fakeAdminClient(), ctx, T3_CONTACT, { tags: ["cliente"] });

    const rows = eventRows("contact.tag_added", "contact", T3_CONTACT);
    expect(rows.length).toBe(1);
    expect(rows[0]!.payload.added_tags).toEqual(["cliente"]);
    expect(rows[0]!.payload.tags).toEqual(["cliente"]);
  });
});
