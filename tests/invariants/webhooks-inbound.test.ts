import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

import { createAdminClient } from "@/lib/supabase/admin";
import { POST } from "@/app/api/v1/webhooks/in/[token]/route";
import { GOV_ORG, GOV_PIPELINE, GOV_STAGE, seedGov, sql } from "./gov-helpers";

function sqlString(v: string): string {
  return `'${v.replace(/'/g, "''")}'`;
}

function sqlLiteral(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (typeof v === "number") return String(v);
  if (typeof v === "boolean") return v ? "true" : "false";
  if (Array.isArray(v)) return `ARRAY[${v.map((x) => sqlString(String(x))).join(",")}]::text[]`;
  if (typeof v === "object") return `${sqlString(JSON.stringify(v))}::jsonb`;
  return sqlString(String(v));
}

type QResult = { data: unknown; error: { message: string; code?: string } | null };
type RowResult = { data: Record<string, unknown> | null; error: { message: string; code?: string } | null };

type FilterOp = "eq" | "is" | "in";
interface Filter {
  op: FilterOp;
  col: string;
  val: unknown;
}

class FakeQuery implements PromiseLike<QResult> {
  private mode: "select" | "update" | "insert" | null = null;
  private selectCols = "*";
  private selectAfterWrite = false;
  private updateData: Record<string, unknown> | null = null;
  private insertData: Record<string, unknown> | null = null;
  private filters: Filter[] = [];
  private orderCol?: string;
  private orderAsc = true;
  private limitN?: number;

  constructor(private table: string) {}

  select(cols: string): this {
    if (this.mode === "update" || this.mode === "insert") {
      this.selectAfterWrite = true;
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

  insert(date: Record<string, unknown>): this {
    this.mode = "insert";
    this.insertData = date;
    return this;
  }

  eq(col: string, val: unknown): this {
    this.filters.push({ op: "eq", col, val });
    return this;
  }

  in(col: string, val: unknown[]): this {
    this.filters.push({ op: "in", col, val });
    return this;
  }

  is(col: string, val: unknown): this {
    this.filters.push({ op: "is", col, val });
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
      if (f.op === "is") return `${f.col} is ${f.val === null ? "null" : sqlLiteral(f.val)}`;
      if (f.op === "in") {
        const list = Array.isArray(f.val) ? f.val : [];
        return `${f.col} in (${list.map((v) => sqlLiteral(v)).join(", ")})`;
      }
      return `${f.col} = ${sqlLiteral(f.val)}`;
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
      if (this.selectAfterWrite) q += ` returning ${this.selectCols}`;
      return q;
    }
    if (this.mode === "insert") {
      const entries = Object.entries(this.insertData!).filter(([, v]) => v !== undefined);
      const cols = entries.map(([k]) => k).join(", ");
      const vals = entries.map(([, v]) => sqlLiteral(v)).join(", ");
      let q = `insert into public.${this.table} (${cols}) values (${vals})`;
      if (this.selectAfterWrite) q += ` returning ${this.selectCols}`;
      return q;
    }
    throw new Error("fakeAdminClient: no mode set (.select()/.update()/.insert() not called)");
  }

  private async execute(): Promise<QResult> {
    try {
      const needsRows = this.mode === "select" || this.selectAfterWrite;
      if (needsRows) {
        const inner = this.toSql();
        const wrapped =
          this.mode === "select"
            ? `select coalesce(json_agg(t), '[]') from (${inner}) t;`
            : `with w as (${inner}) select coalesce(json_agg(w), '[]') from w;`;
        const out = sql(wrapped);
        return { data: JSON.parse(out || "[]"), error: null };
      }
      sql(`${this.toSql()};`);
      return { data: null, error: null };
    } catch (err) {
      const stderr = (err as { stderr?: string }).stderr ?? (err as Error).message;
      const code = stderr.includes("duplicate key value violates unique constraint") ? "23505" : undefined;
      return { data: null, error: { message: stderr, code } };
    }
  }

  then<TResult1 = QResult, TResult2 = never>(
    onfulfilled?: ((value: QResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }

  async maybeSingle(): Promise<RowResult> {
    const { data: date, error } = await this.execute();
    if (error) return { data: null, error };
    const rows = (date as Array<Record<string, unknown>>) ?? [];
    return { data: rows[0] ?? null, error: null };
  }

  async single(): Promise<RowResult> {
    const { data: date, error } = await this.execute();
    if (error) return { data: null, error };
    const rows = (date as Array<Record<string, unknown>>) ?? [];
    if (rows.length !== 1) return { data: null, error: { message: `expected 1 row, got ${rows.length}` } };
    return { data: rows[0]!, error: null };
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
    from: (table: string) => new FakeQuery(table),
    rpc: (name: string, params: Record<string, unknown>): Promise<QResult> => {
      return (async () => {

        if (name === "fn_decrypt_oauth") {
          try {
            const ct = String((params as { ciphertext: string }).ciphertext);
            const out = sql(
              `select public.fn_decrypt_oauth(${sqlString(ct)}::bytea);`,
            ).trim();
            return { data: out || null, error: null };
          } catch (err) {
            return { data: null, error: { message: (err as Error).message } };
          }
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

vi.mocked(createAdminClient).mockReturnValue(fakeAdminClient());

function rows(query: string): Array<Record<string, unknown>> {
  const out = sql(`select coalesce(json_agg(t), '[]') from (${query}) t;`);
  return JSON.parse(out || "[]");
}

function reqCtx(token: string) {
  return { params: Promise.resolve({ token }) };
}

function jsonReq(token: string, body: Record<string, unknown>, headers: Record<string, string> = {}) {
  return new NextRequest(`http://localhost/api/v1/webhooks/in/${token}`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json", ...headers },
  });
}

function formReq(token: string, rawBody: string) {
  return new NextRequest(`http://localhost/api/v1/webhooks/in/${token}`, {
    method: "POST",
    body: rawBody,
    headers: { "content-type": "application/x-www-form-urlencoded" },
  });
}



const WHIN_SOURCE_JSON = "dddddddd-5555-4000-8000-000000000001";
const WHIN_SOURCE_FORM = "dddddddd-5555-4000-8000-000000000002";
const WHIN_SOURCE_INACTIVE = "dddddddd-5555-4000-8000-000000000003";
const WHIN_SOURCE_SECRET = "dddddddd-5555-4000-8000-000000000004";
const WHIN_SOURCE_RESPONDI = "dddddddd-5555-4000-8000-000000000005";
const WHIN_SOURCE_RDSTATION = "dddddddd-5555-4000-8000-000000000006";
const WHIN_SOURCE_ELEMENTOR = "dddddddd-5555-4000-8000-000000000007";


const WHIN_ORG_B = "ffffffff-0000-4000-8000-000000000101";
const WHIN_PIPELINE_B = "ffffffff-5555-4000-8000-000000000101";
const WHIN_STAGE_B = "ffffffff-5555-4000-8000-000000000102";
const WHIN_SOURCE_RESPONDI_B = "ffffffff-5555-4000-8000-000000000103";
const TOKEN_RESPONDI_B = "wh-in-respondi-org-b-token-1234";
const WHIN_SOURCE_RDSTATION_B = "ffffffff-5555-4000-8000-000000000104";
const TOKEN_RDSTATION_B = "wh-in-rdstation-org-b-token-1234";
const SECRET = "test-webhook-secret-abc123";
const REDIRECT_TO = "https://example.com/obrigado";

const TOKEN_JSON = "wh-in-json-token-1234";
const TOKEN_FORM = "wh-in-form-token-1234";
const TOKEN_INACTIVE = "wh-in-inactive-token-1234";
const TOKEN_SECRET = "wh-in-secret-token-1234";
const TOKEN_UNKNOWN = "wh-in-does-not-exist-1234";
const TOKEN_RESPONDI = "wh-in-respondi-token-1234";
const TOKEN_RDSTATION = "wh-in-rdstation-token-1234";
const TOKEN_ELEMENTOR = "wh-in-elementor-token-1234";


const RESPONDI_FIXTURE = JSON.parse(
  readFileSync("tests/fixtures/webhooks/respondi-imobiliario.json", "utf8"),
) as Record<string, unknown>;

function respondiPayload(
  respondentId: string,
  phone: string,
  email: string,
  overrides: (p: Record<string, unknown>) => void = () => {},
) {
  const clone = JSON.parse(JSON.stringify(RESPONDI_FIXTURE)) as Record<string, unknown>;
  const respondent = clone.respondent as Record<string, unknown>;
  respondent.respondent_id = respondentId;
  const answers = respondent.answers as Record<string, unknown>;
  answers["Qual é o melhor WhatsApp para falarmos sobre essa análise?"] = phone;
  answers["Qual é o seu melhor e-mail?"] = email;
  overrides(clone);
  return clone;
}

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.webhook_sources
      (id, organization_id, name, path_token, default_pipeline_id, default_stage_id)
      values ('${WHIN_SOURCE_JSON}', '${GOV_ORG}', 'JSON source', '${TOKEN_JSON}', '${GOV_PIPELINE}', '${GOV_STAGE}')
      on conflict do nothing;
    insert into public.webhook_sources
      (id, organization_id, name, path_token, default_pipeline_id, default_stage_id, redirect_to)
      values ('${WHIN_SOURCE_FORM}', '${GOV_ORG}', 'Form source', '${TOKEN_FORM}', '${GOV_PIPELINE}', '${GOV_STAGE}', '${REDIRECT_TO}')
      on conflict do nothing;
    insert into public.webhook_sources
      (id, organization_id, name, path_token, default_pipeline_id, default_stage_id, is_active)
      values ('${WHIN_SOURCE_INACTIVE}', '${GOV_ORG}', 'Inactive source', '${TOKEN_INACTIVE}', '${GOV_PIPELINE}', '${GOV_STAGE}', false)
      on conflict do nothing;
    -- migration 0039: secret é cifrado at-rest. Configura a GUC da chave no
    -- database efêmero (sessões novas herdam — o fake rpc de decrypt precisa)
    -- e cifra o fixture na MESMA sessão via set_config.
    do $guc$ begin
      execute format('alter database %I set app.nuvemshop_oauth_key = %L',
                     current_database(), 'test-guc-key-0123456789abcdef0123456789abcdef');
    end $guc$;
    select set_config('app.nuvemshop_oauth_key', 'test-guc-key-0123456789abcdef0123456789abcdef', false);
    insert into public.webhook_sources
      (id, organization_id, name, path_token, default_pipeline_id, default_stage_id, secret_encrypted)
      values ('${WHIN_SOURCE_SECRET}', '${GOV_ORG}', 'Secret source', '${TOKEN_SECRET}', '${GOV_PIPELINE}', '${GOV_STAGE}', public.fn_encrypt_oauth('${SECRET}'))
      on conflict do nothing;
    insert into public.webhook_sources
      (id, organization_id, name, path_token, default_pipeline_id, default_stage_id)
      values ('${WHIN_SOURCE_RESPONDI}', '${GOV_ORG}', 'Respondi — Decola Aí Imobiliário', '${TOKEN_RESPONDI}', '${GOV_PIPELINE}', '${GOV_STAGE}')
      on conflict do nothing;
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${WHIN_ORG_B}', 'gov-inv-whin-org-b', 'Gov Invariant Webhooks-In Org B', 'Gov Inv Whin B')
      on conflict do nothing;
    insert into public.crm_pipelines (id, organization_id, name, slug)
      values ('${WHIN_PIPELINE_B}', '${WHIN_ORG_B}', 'Pipeline B', 'pipeline-b')
      on conflict do nothing;
    insert into public.crm_stages (id, organization_id, pipeline_id, name, slug, position)
      values ('${WHIN_STAGE_B}', '${WHIN_ORG_B}', '${WHIN_PIPELINE_B}', 'Novo', 'novo', 1000)
      on conflict do nothing;
    insert into public.webhook_sources
      (id, organization_id, name, path_token, default_pipeline_id, default_stage_id)
      values ('${WHIN_SOURCE_RESPONDI_B}', '${WHIN_ORG_B}', 'Respondi Org B', '${TOKEN_RESPONDI_B}', '${WHIN_PIPELINE_B}', '${WHIN_STAGE_B}')
      on conflict do nothing;
    insert into public.webhook_sources
      (id, organization_id, name, path_token, default_pipeline_id, default_stage_id)
      values ('${WHIN_SOURCE_RDSTATION}', '${GOV_ORG}', 'RD Station JBA (fixture)', '${TOKEN_RDSTATION}', '${GOV_PIPELINE}', '${GOV_STAGE}')
      on conflict do nothing;
    insert into public.webhook_sources
      (id, organization_id, name, path_token, default_pipeline_id, default_stage_id)
      values ('${WHIN_SOURCE_RDSTATION_B}', '${WHIN_ORG_B}', 'RD Station Org B', '${TOKEN_RDSTATION_B}', '${WHIN_PIPELINE_B}', '${WHIN_STAGE_B}')
      on conflict do nothing;
    insert into public.webhook_sources
      (id, organization_id, name, path_token, default_pipeline_id, default_stage_id)
      values ('${WHIN_SOURCE_ELEMENTOR}', '${GOV_ORG}', 'Elementor Pro (fixture)', '${TOKEN_ELEMENTOR}', '${GOV_PIPELINE}', '${GOV_STAGE}')
      on conflict do nothing;
  `);
});

describe("POST /api/v1/webhooks/in/[token] (Task 6)", () => {
  it("case 1 — Happy JSON: creates contact + lead, logs event, updates last_received_at", async () => {
    const body = { nome: "Ana", telefone: "11998765432", utm_source: "ig", empresa: "ACME" };
    const res = await POST(jsonReq(TOKEN_JSON, body), reqCtx(TOKEN_JSON));
    expect(res.status).toBe(200);
    const json = (await res.json()) as { data: { lead_id: string } };
    const leadId = json.data.lead_id;
    expect(leadId).toBeTruthy();

    const leadRows = rows(`select * from public.crm_leads where id = '${leadId}'`);
    expect(leadRows.length).toBe(1);
    const lead = leadRows[0]!;
    expect(lead.title).toBe("Ana");
    expect(lead.source).toBe("webhook");
    expect((lead.custom_fields as Record<string, unknown>).empresa).toBe("ACME");
    expect((lead.source_metadata as Record<string, unknown>).utm_source).toBe("ig");
    expect(lead.organization_id).toBe(GOV_ORG);

    const contactRows = rows(`select * from public.contacts where id = '${lead.contact_id}'`);
    expect(contactRows.length).toBe(1);
    expect(contactRows[0]!.phone_number).toBe("+5511998765432");

    const eventRows = rows(
      `select * from public.event_log where event_type = 'lead.created' and entity_kind = 'crm_lead' and entity_id = '${leadId}'`,
    );
    expect(eventRows.length).toBe(1);

    const logRows = rows(
      `select * from public.webhook_events_log where webhook_path_token = '${TOKEN_JSON}' order by received_at desc limit 1`,
    );
    expect(logRows.length).toBe(1);
    expect(logRows[0]!.provider).toBe("generic");

    const sourceRows = rows(`select last_received_at from public.webhook_sources where id = '${WHIN_SOURCE_JSON}'`);
    expect(sourceRows[0]!.last_received_at).not.toBeNull();
  });

  it("case 2 — form-post: 303 + Location = redirect_to, lead created", async () => {
    const res = await POST(formReq(TOKEN_FORM, "nome=Bia&telefone=11912345678"), reqCtx(TOKEN_FORM));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(REDIRECT_TO);

    const leadRows = rows(
      `select * from public.crm_leads where organization_id = '${GOV_ORG}' and title = 'Bia'`,
    );
    expect(leadRows.length).toBe(1);
  });

  it("case 3 — non-existent token and inactive source return identical 404", async () => {
    const resUnknown = await POST(jsonReq(TOKEN_UNKNOWN, { nome: "X" }), reqCtx(TOKEN_UNKNOWN));
    expect(resUnknown.status).toBe(404);
    const bodyUnknown = (await resUnknown.json()) as { error: { code: string } };

    const resInactive = await POST(jsonReq(TOKEN_INACTIVE, { nome: "X" }), reqCtx(TOKEN_INACTIVE));
    expect(resInactive.status).toBe(404);
    const bodyInactive = (await resInactive.json()) as { error: { code: string } };

    expect(bodyUnknown.error.code).toBe(bodyInactive.error.code);
    expect(bodyUnknown.error.code).toBe("not_found");
  });

  it("case 4 — source with secret: no 401 signature + no lead; with correct signature 200", async () => {
    const rawBody = JSON.stringify({ nome: "Carla", telefone: "11955554444" });

    const reqInSig = new NextRequest(`http://localhost/api/v1/webhooks/in/${TOKEN_SECRET}`, {
      method: "POST",
      body: rawBody,
      headers: { "content-type": "application/json" },
    });
    const resInSig = await POST(reqInSig, reqCtx(TOKEN_SECRET));
    expect(resInSig.status).toBe(401);
    expect(rows(`select * from public.crm_leads where title = 'Carla'`).length).toBe(0);

    const validSig = createHmac("sha256", SECRET).update(rawBody).digest("hex");
    const reqWithSig = new NextRequest(`http://localhost/api/v1/webhooks/in/${TOKEN_SECRET}`, {
      method: "POST",
      body: rawBody,
      headers: { "content-type": "application/json", "x-deskcomm-signature": validSig },
    });
    const resWithSig = await POST(reqWithSig, reqCtx(TOKEN_SECRET));
    expect(resWithSig.status).toBe(200);
    expect(rows(`select * from public.crm_leads where title = 'Carla'`).length).toBe(1);
  });

  it("case 5 — payload without name/phone/email: 400 invalid_request, no lead", async () => {
    const before = rows(`select count(*) as n from public.crm_leads where organization_id = '${GOV_ORG}'`)[0]!.n;
    const res = await POST(jsonReq(TOKEN_JSON, { utm_source: "ig", empresa: "ACME" }), reqCtx(TOKEN_JSON));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("invalid_request");
    const after = rows(`select count(*) as n from public.crm_leads where organization_id = '${GOV_ORG}'`)[0]!.n;
    expect(after).toBe(before);
  });

  it("case 6 — isolation: organization_id of the lead comes from the SOURCE, never from the body", async () => {
    const spoof = { nome: "Isolamento", telefone: "11999998888", organization_id: "11111111-1111-4111-8111-111111111111" };
    const res = await POST(jsonReq(TOKEN_JSON, spoof), reqCtx(TOKEN_JSON));
    expect(res.status).toBe(200);
    const leadRows = rows(`select * from public.crm_leads where title = 'Isolamento'`);
    expect(leadRows.length).toBe(1);
    expect(leadRows[0]!.organization_id).toBe(GOV_ORG);

    expect((leadRows[0]!.custom_fields as Record<string, unknown>).organization_id).toBe(
      "11111111-1111-4111-8111-111111111111",
    );
  });

  it("bonus — phone that fails normalizePhoneBR goes to source_metadata.raw_phone (observability)", async () => {
    const res = await POST(jsonReq(TOKEN_JSON, { nome: "Carlos", telefone: "abc-invalid" }), reqCtx(TOKEN_JSON));
    expect(res.status).toBe(200);
    const leadRows = rows(`select * from public.crm_leads where title = 'Carlos'`);
    expect(leadRows.length).toBe(1);
    expect((leadRows[0]!.source_metadata as Record<string, unknown>).raw_phone).toBe("abc-invalid");
    expect(leadRows[0]!.contact_id).toBeNull();
  });

  it("case 7 — phone already has an active contact: reuse the existing contact, do not duplicate it", async () => {
    const preexistingId = "dddddddd-6666-4000-8000-000000000001";
    const phone = "+5511977776666";
    sql(`
      insert into public.contacts (id, organization_id, name, phone_number, source)
      values ('${preexistingId}', '${GOV_ORG}', 'Duda Preexistente', '${phone}', 'manual')
      on conflict do nothing;
    `);

    const res = await POST(jsonReq(TOKEN_JSON, { nome: "Duda", telefone: "11977776666" }), reqCtx(TOKEN_JSON));
    expect(res.status).toBe(200);
    const json = (await res.json()) as { data: { lead_id: string } };

    const leadRows = rows(`select * from public.crm_leads where id = '${json.data.lead_id}'`);
    expect(leadRows.length).toBe(1);
    expect(leadRows[0]!.contact_id).toBe(preexistingId);

    const contactCount = Number(
      rows(
        `select count(*) as n from public.contacts where organization_id = '${GOV_ORG}' and phone_number = '${phone}'`,
      )[0]!.n,
    );
    expect(contactCount).toBe(1);







  });

  it("case 8 — just name and email: create the contact (without phone number) and link the card to it (#3719)", async () => {
    const email = "isca.sem.telefone@example.com";
    const res = await POST(jsonReq(TOKEN_JSON, { nome: "Isca Sem Telefone", email }), reqCtx(TOKEN_JSON));
    expect(res.status).toBe(200);
    const leadId = ((await res.json()) as { data: { lead_id: string } }).data.lead_id;

    const lead = rows(`select * from public.crm_leads where id = '${leadId}'`)[0]!;
    expect(lead.contact_id, "o card nasceu sem contato").not.toBeNull();

    const contactLocal = rows(`select * from public.contacts where id = '${lead.contact_id}'`)[0]!;
    expect(contactLocal.organization_id).toBe(GOV_ORG);
    expect(contactLocal.name).toBe("Isca Sem Telefone");
    expect(contactLocal.email_normalized).toBe(email);
    expect(contactLocal.phone_number).toBeNull();
    expect(contactLocal.source).toBe("webhook");
  });

  it("case 9 — phone that arrives LATER with the same email: completes the contact and issues contact.phone_added (#3719)", async () => {
    const email = "completa.telefone@example.com";
    const phoneLocal = "+5511977770042";
    const preexisting = "dddddddd-8888-4000-8000-000000000001";
    sql(`
      insert into public.contacts (id, organization_id, name, email, source)
      values ('${preexisting}', '${GOV_ORG}', 'Completa Telefone', '${email}', 'manual')
      on conflict do nothing;
    `);

    const res = await POST(
      jsonReq(TOKEN_JSON, { nome: "Completa Telefone", email, telefone: phoneLocal }),
      reqCtx(TOKEN_JSON),
    );
    expect(res.status).toBe(200);
    const leadId = ((await res.json()) as { data: { lead_id: string } }).data.lead_id;

    const lead = rows(`select * from public.crm_leads where id = '${leadId}'`)[0]!;
    expect(lead.contact_id, "criou um segundo contato em vez de completar o existente").toBe(preexisting);

    const contactLocal = rows(`select * from public.contacts where id = '${preexisting}'`)[0]!;
    expect(contactLocal.phone_number, "o telefone do envio foi descartado").toBe(phoneLocal);



    const events = rows(
      `select * from public.event_log where event_type = 'contact.phone_added' and entity_id = '${preexisting}'`,
    );
    expect(events.length, "a transição não foi anunciada").toBe(1);
    expect((events[0]!.payload as Record<string, unknown>).phone_number).toBe(phoneLocal);
  });

  it.skip("rate limit 429 after window burst — covered by in-memory fallback unit test", () => {});
});

describe("POST /api/v1/webhooks/in/[token] — Respondi (payload aninhado, achado 2026-08-25)", () => {
  it("case 1 — actual sending of Respondi creates contact + lead with mapped fields, company title+name, recorded consent", async () => {
    const payload = respondiPayload("resp-int-happy-0001", "55 15988880001", "maria.exemplo+0001@example.com");
    const res = await POST(jsonReq(TOKEN_RESPONDI, payload), reqCtx(TOKEN_RESPONDI));
    expect(res.status).toBe(200);
    const json = (await res.json()) as { data: { lead_id: string } };
    const leadId = json.data.lead_id;
    expect(leadId).toBeTruthy();

    const leadRows = rows(`select * from public.crm_leads where id = '${leadId}'`);
    expect(leadRows.length).toBe(1);
    const lead = leadRows[0]!;

    expect(lead.title).toBe("Exemplo Incorporadora — Maria Exemplo");
    expect(lead.external_id).toBe("respondi:resp-int-happy-0001");
    const cf = lead.custom_fields as Record<string, unknown>;
    expect(cf.company_name).toBe("Exemplo Incorporadora");
    expect(cf.segment).toBe("Incorporadora");
    expect(cf.viable_investment_range).toBe("De R$ 4 mil a R$ 7 mil por mês");
    expect(cf.respondi_score).toBe("55");
    expect(cf.respondi_form_id).toBe("9FiY9mrO");
    expect(cf.consent_marketing_status).toBe("granted");

    const contactRows = rows(`select * from public.contacts where id = '${lead.contact_id}'`);
    expect(contactRows.length).toBe(1);
    const contact = contactRows[0]!;
    expect(contact.phone_number).toBe("+5515988880001");
    expect(contact.email).toBe("maria.exemplo+0001@example.com");
    const consent = contact.consent as { marketing: { granted_at: string | null; source: string | null } };
    expect(consent.marketing.granted_at).not.toBeNull();
    expect(consent.marketing.source).toBe("webhook:respondi");
  });

  it("case 2 — the SAME submission (same respondent_id) resent does not duplicate the lead (idempotence via respondent_id)", async () => {
    const payload = respondiPayload("resp-int-idempotent-0002", "55 15988880002", "maria.exemplo+0002@example.com");
    const res1 = await POST(jsonReq(TOKEN_RESPONDI, payload), reqCtx(TOKEN_RESPONDI));
    expect(res1.status).toBe(200);
    const leadId1 = ((await res1.json()) as { data: { lead_id: string } }).data.lead_id;

    const res2 = await POST(jsonReq(TOKEN_RESPONDI, payload), reqCtx(TOKEN_RESPONDI));
    expect(res2.status).toBe(200);
    const leadId2 = ((await res2.json()) as { data: { lead_id: string } }).data.lead_id;

    expect(leadId2).toBe(leadId1);
    const count = Number(
      rows(`select count(*) as n from public.crm_leads where external_id = 'respondi:resp-int-idempotent-0002'`)[0]!
        .n,
    );
    expect(count).toBe(1);
  });

  it("case 3 — consent refused: lead is created, the refusal is STAMPED on the contact (declined_at) and becomes an activity on the timeline", async () => {
    const payload = respondiPayload("resp-int-declined-0003", "55 15988880003", "maria.exemplo+0003@example.com", (p) => {
      const respondent = p.respondent as Record<string, unknown>;
      const rawAnswers = respondent.raw_answers as Array<Record<string, unknown>>;
      const legaltext = rawAnswers.find(
        (r) => (r.question as Record<string, unknown>).question_type === "legaltext",
      )!;
      legaltext.answer = "no";
      (respondent.answers as Record<string, unknown>)["Autorização de contato"] = "Não aceito";
    });

    const res = await POST(jsonReq(TOKEN_RESPONDI, payload), reqCtx(TOKEN_RESPONDI));
    expect(res.status).toBe(200);
    const leadId = ((await res.json()) as { data: { lead_id: string } }).data.lead_id;

    const lead = rows(`select * from public.crm_leads where id = '${leadId}'`)[0]!;
    expect((lead.custom_fields as Record<string, unknown>).consent_marketing_status).toBe("declined");

    const contact = rows(`select * from public.contacts where id = '${lead.contact_id}'`)[0]!;
    const consent = contact.consent as {
      marketing: { granted_at: string | null; declined_at?: string | null; source?: string | null };
    };

    expect(consent.marketing.granted_at).toBeNull();
    expect(consent.marketing.declined_at).toBeTruthy();
    expect(consent.marketing.source).toBe("webhook:respondi");

    const activityRows = rows(
      `select * from public.crm_lead_activities where lead_id = '${leadId}' and type = 'consent_declined'`,
    );
    expect(activityRows.length).toBe(1);
    expect(activityRows[0]!.actor_kind).toBe("system");
  });

  it("case 3b — whoever was ALREADY a contact and now refuses is also stamped (the branch that INSERT does not reach)", async () => {
    const phoneLocal = "55 15988880031";
    const email = "maria.exemplo+0031@example.com";

    const grants = respondiPayload("resp-int-decl-0031-a", phoneLocal, email);
    const r1 = await POST(jsonReq(TOKEN_RESPONDI, grants), reqCtx(TOKEN_RESPONDI));
    expect(r1.status).toBe(200);
    const lead1 = ((await r1.json()) as { data: { lead_id: string } }).data.lead_id;
    const contactId = rows(`select contact_id from public.crm_leads where id = '${lead1}'`)[0]!
      .contact_id as string;
    const beforeLocal = rows(`select consent from public.contacts where id = '${contactId}'`)[0]!
      .consent as { marketing: { granted_at: string | null; declined_at?: string | null } };
    expect(beforeLocal.marketing.granted_at).not.toBeNull();
    expect(beforeLocal.marketing.declined_at ?? null).toBeNull();

    const refusal = respondiPayload("resp-int-decl-0031-b", phoneLocal, email, (p) => {
      const respondent = p.respondent as Record<string, unknown>;
      const rawAnswers = respondent.raw_answers as Array<Record<string, unknown>>;
      const legaltext = rawAnswers.find(
        (r) => (r.question as Record<string, unknown>).question_type === "legaltext",
      )!;
      legaltext.answer = "no";
      (respondent.answers as Record<string, unknown>)["Autorização de contato"] = "Não aceito";
    });
    const r2 = await POST(jsonReq(TOKEN_RESPONDI, refusal), reqCtx(TOKEN_RESPONDI));
    expect(r2.status).toBe(200);


    const lead2 = ((await r2.json()) as { data: { lead_id: string } }).data.lead_id;
    expect(rows(`select contact_id from public.crm_leads where id = '${lead2}'`)[0]!.contact_id).toBe(
      contactId,
    );
    const afterLocal = rows(`select consent from public.contacts where id = '${contactId}'`)[0]!
      .consent as { marketing: { granted_at: string | null; declined_at?: string | null } };
    expect(afterLocal.marketing.declined_at).toBeTruthy();
    expect(afterLocal.marketing.granted_at).toBeNull();
  });

  it("case 3c — form WITHOUT the authorization question: nothing is stamped (no one asked ≠ said no)", async () => {
    const payload = respondiPayload("resp-int-sem-legaltext-0032", "55 15988880032", "maria.exemplo+0032@example.com", (p) => {
      const respondent = p.respondent as Record<string, unknown>;
      respondent.raw_answers = (respondent.raw_answers as Array<Record<string, unknown>>).filter(
        (r) => (r.question as Record<string, unknown>).question_type !== "legaltext",
      );
      const answers = respondent.answers as Record<string, unknown>;
      for (const k of Object.keys(answers)) {
        if (/autoriza|aceito receber|consent/i.test(k)) delete answers[k];
      }
    });

    const res = await POST(jsonReq(TOKEN_RESPONDI, payload), reqCtx(TOKEN_RESPONDI));
    expect(res.status).toBe(200);
    const leadId = ((await res.json()) as { data: { lead_id: string } }).data.lead_id;
    const lead = rows(`select * from public.crm_leads where id = '${leadId}'`)[0]!;

    const contact = rows(`select * from public.contacts where id = '${lead.contact_id}'`)[0]!;
    const consent = contact.consent as {
      marketing: { granted_at: string | null; declined_at?: string | null };
    };
    expect(consent.marketing.granted_at).toBeNull();

    expect(consent.marketing.declined_at ?? null).toBeNull();
  });

  it("case 4 — compatibility: the internal 'Send test lead' button (generic payload) continues to work without going through the Reply path", async () => {


    const res = await POST(
      jsonReq(TOKEN_JSON, { nome: "Lead de Teste", telefone: "11999990000", utm_source: "teste" }),
      reqCtx(TOKEN_JSON),
    );
    expect(res.status).toBe(200);
    const leadId = ((await res.json()) as { data: { lead_id: string } }).data.lead_id;
    const lead = rows(`select * from public.crm_leads where id = '${leadId}'`)[0]!;
    expect(lead.title).toBe("Lead de Teste");
  });

  it("case 5 — field (company) missing when sending: title falls to name, without breaking", async () => {
    const payload = respondiPayload("resp-int-sem-empresa-0005", "55 15988880005", "maria.exemplo+0005@example.com", (p) => {
      const respondent = p.respondent as Record<string, unknown>;
      delete (respondent.answers as Record<string, unknown>)["Qual é o nome da sua empresa?"];
    });
    const res = await POST(jsonReq(TOKEN_RESPONDI, payload), reqCtx(TOKEN_RESPONDI));
    expect(res.status).toBe(200);
    const leadId = ((await res.json()) as { data: { lead_id: string } }).data.lead_id;
    const lead = rows(`select * from public.crm_leads where id = '${leadId}'`)[0]!;
    expect(lead.title).toBe("Maria Exemplo");
    expect((lead.custom_fields as Record<string, unknown>).company_name).toBeUndefined();
  });

  it("case 6 — SAME email, DIFFERENT phone: conflict 23505 due to email not orphaning the lead (found from the previous fix)", async () => {
    const preexistingId = "dddddddd-7777-4000-8000-000000000001";
    const sharedEmail = "colisao.email@example.com";
    sql(`
      insert into public.contacts (id, organization_id, name, phone_number, email, source)
      values ('${preexistingId}', '${GOV_ORG}', 'Dono Original do E-mail', '+5515900000001', '${sharedEmail}', 'manual')
      on conflict do nothing;
    `);

    const payload = respondiPayload("resp-int-mesmo-email-0006", "55 15900000099", sharedEmail);
    const res = await POST(jsonReq(TOKEN_RESPONDI, payload), reqCtx(TOKEN_RESPONDI));
    expect(res.status).toBe(200);
    const leadId = ((await res.json()) as { data: { lead_id: string } }).data.lead_id;

    const lead = rows(`select * from public.crm_leads where id = '${leadId}'`)[0]!;

    expect(lead.contact_id).not.toBeNull();
    expect(lead.contact_id).toBe(preexistingId);


    const emailCount = Number(
      rows(
        `select count(*) as n from public.contacts where organization_id = '${GOV_ORG}' and email_normalized = '${sharedEmail}'`,
      )[0]!.n,
    );
    expect(emailCount).toBe(1);
  });

  it("case 7 — SAME phone: continues reusing the existing phone contact (email fallback regression)", async () => {
    const preexistingId = "dddddddd-7777-4000-8000-000000000002";
    const sharedPhone = "+5515900000002";
    sql(`
      insert into public.contacts (id, organization_id, name, phone_number, email, source)
      values ('${preexistingId}', '${GOV_ORG}', 'Dono Original do Telefone', '${sharedPhone}', 'outro.email@example.com', 'manual')
      on conflict do nothing;
    `);

    const payload = respondiPayload("resp-int-mesmo-telefone-0007", "55 15900000002", "email.novo.0007@example.com");
    const res = await POST(jsonReq(TOKEN_RESPONDI, payload), reqCtx(TOKEN_RESPONDI));
    expect(res.status).toBe(200);
    const leadId = ((await res.json()) as { data: { lead_id: string } }).data.lead_id;

    const lead = rows(`select * from public.crm_leads where id = '${leadId}'`)[0]!;
    expect(lead.contact_id).toBe(preexistingId);

    const phoneCount = Number(
      rows(
        `select count(*) as n from public.contacts where organization_id = '${GOV_ORG}' and phone_number = '${sharedPhone}'`,
      )[0]!.n,
    );
    expect(phoneCount).toBe(1);
  });

  it("case 8 — DIFFERENT organizations: same email and same phone number in two organizations never cross paths", async () => {
    const sharedEmail = "cross.org@example.com";
    const sharedPhoneDigits = "15900000008";

    const payloadOrg = respondiPayload(
      "resp-int-org-a-0008",
      `55 ${sharedPhoneDigits}`,
      sharedEmail,
    );
    const resLocal = await POST(jsonReq(TOKEN_RESPONDI, payloadOrg), reqCtx(TOKEN_RESPONDI));
    expect(resLocal.status).toBe(200);
    const leadIdLocal = ((await resLocal.json()) as { data: { lead_id: string } }).data.lead_id;

    const payloadOrgB = respondiPayload(
      "resp-int-org-b-0008",
      `55 ${sharedPhoneDigits}`,
      sharedEmail,
    );
    const resB = await POST(jsonReq(TOKEN_RESPONDI_B, payloadOrgB), reqCtx(TOKEN_RESPONDI_B));
    expect(resB.status).toBe(200);
    const leadIdB = ((await resB.json()) as { data: { lead_id: string } }).data.lead_id;

    const leadLocal = rows(`select * from public.crm_leads where id = '${leadIdLocal}'`)[0]!;
    const leadB = rows(`select * from public.crm_leads where id = '${leadIdB}'`)[0]!;
    expect(leadLocal.organization_id).toBe(GOV_ORG);
    expect(leadB.organization_id).toBe(WHIN_ORG_B);

    expect(leadLocal.contact_id).not.toBe(leadB.contact_id);

    const contactLocal1 = rows(`select * from public.contacts where id = '${leadLocal.contact_id}'`)[0]!;
    const contactB = rows(`select * from public.contacts where id = '${leadB.contact_id}'`)[0]!;
    expect(contactLocal1.organization_id).toBe(GOV_ORG);
    expect(contactB.organization_id).toBe(WHIN_ORG_B);
    expect(contactLocal1.email).toBe(sharedEmail);
    expect(contactB.email).toBe(sharedEmail);
  });

  it("9. the reunion BY EMAIL respects the organization — the branch that case 8 does not reach", async () => {
    const emailShared = "ramo.email@example.com";


    const resLocal = await POST(
      jsonReq(TOKEN_RESPONDI, respondiPayload("resp-int-email-a", "55 15900000009", emailShared)),
      reqCtx(TOKEN_RESPONDI),
    );
    expect(resLocal.status).toBe(200);
    const leadLocal = rows(
      `select * from public.crm_leads where id = '${((await resLocal.json()) as { data: { lead_id: string } }).data.lead_id}'`,
    )[0]!;

    const resB = await POST(
      jsonReq(TOKEN_RESPONDI_B, respondiPayload("resp-int-email-b", "55 15900000010", emailShared)),
      reqCtx(TOKEN_RESPONDI_B),
    );
    expect(resB.status).toBe(200);
    const leadB = rows(
      `select * from public.crm_leads where id = '${((await resB.json()) as { data: { lead_id: string } }).data.lead_id}'`,
    )[0]!;

    expect(leadLocal.organization_id).toBe(GOV_ORG);
    expect(leadB.organization_id).toBe(WHIN_ORG_B);
    expect(leadLocal.contact_id).not.toBe(leadB.contact_id);

    const contactBLocal = rows(`select * from public.contacts where id = '${leadB.contact_id}'`)[0]!;
    expect(contactBLocal.organization_id, "o contato da org B nasceu na org errada").toBe(WHIN_ORG_B);

    const resB2 = await POST(
      jsonReq(TOKEN_RESPONDI_B, respondiPayload("resp-int-email-b2", "55 15900000011", emailShared)),
      reqCtx(TOKEN_RESPONDI_B),
    );
    expect(resB2.status).toBe(200);
    const leadB2 = rows(
      `select * from public.crm_leads where id = '${((await resB2.json()) as { data: { lead_id: string } }).data.lead_id}'`,
    )[0]!;
    expect(leadB2.contact_id, "o reencontro por e-mail não achou o contato da própria org").toBe(
      leadB.contact_id,
    );

    const contactsWithThisEmail = rows(
      `select organization_id from public.contacts where email_normalized = '${emailShared}' and is_merged_into is null order by organization_id`,
    );
    expect(contactsWithThisEmail, "deveria haver exatamente um contato por organização").toHaveLength(2);
  });
});

describe("POST /api/v1/webhooks/in/[token] — initial classification (2026-08-25)", () => {
  it("case 9 — 'I still can't invest' DOES NOT disqualify: becomes class D (strong signal, lead remains in the CRM)", async () => {
    const payload = respondiPayload("resp-int-classe-d-0009", "55 15988880009", "maria.exemplo+0009@example.com", (p) => {
      const respondent = p.respondent as Record<string, unknown>;
      (respondent.answers as Record<string, unknown>)[
        "Considerando estratégia, tecnologia, atendimento e mídia, qual faixa de investimento seria viável para sua empresa crescer?"
      ] = "Ainda não posso investir";
    });
    const res = await POST(jsonReq(TOKEN_RESPONDI, payload), reqCtx(TOKEN_RESPONDI));
    expect(res.status).toBe(200);
    const leadId = ((await res.json()) as { data: { lead_id: string } }).data.lead_id;

    const lead = rows(`select * from public.crm_leads where id = '${leadId}'`)[0]!;
    const cf = lead.custom_fields as Record<string, unknown>;
    expect(cf.classificacao_inicial_status).toBe("classificado");
    expect(cf.classificacao_inicial_classe).toBe("D");


    const activityRows = rows(
      `select id from public.crm_lead_activities where lead_id = '${leadId}' and type = 'lead_disqualified'`,
    );
    expect(activityRows).toHaveLength(0);
  });

  it("case 9b — REGRESSION: low budget range but WITHOUT the exact phrase does not force D — score decides (fixture: score 55 → class B)", async () => {
    const payload = respondiPayload("resp-int-nao-forca-d-0009b", "55 15988880019", "maria.exemplo+0019@example.com", (p) => {
      const respondent = p.respondent as Record<string, unknown>;
      const answers = respondent.answers as Record<string, unknown>;
      answers[
        "Considerando estratégia, tecnologia, atendimento e mídia, qual faixa de investimento seria viável para sua empresa crescer?"
      ] = "Até R$ 2 mil";
      answers["Quanto sua empresa investe atualmente em marketing por mês?"] = "Até R$ 2 mil";
    });
    const res = await POST(jsonReq(TOKEN_RESPONDI, payload), reqCtx(TOKEN_RESPONDI));
    expect(res.status).toBe(200);
    const leadId = ((await res.json()) as { data: { lead_id: string } }).data.lead_id;

    const lead = rows(`select * from public.crm_leads where id = '${leadId}'`)[0]!;
    const cf = lead.custom_fields as Record<string, unknown>;
    expect(cf.classificacao_inicial_classe, "orçamento baixo sozinho não pode forçar D").not.toBe("D");
    expect(cf.classificacao_inicial_classe).toBe("B");
    expect(cf.classificacao_inicial_percentual).toBe("55");
  });

  it("case 10 — consent refused disqualifies the classification (reason no_consent), in addition to generating consent_declined", async () => {
    const payload = respondiPayload("resp-int-desq-consent-0010", "55 15988880010", "maria.exemplo+0010@example.com", (p) => {
      const respondent = p.respondent as Record<string, unknown>;
      const rawAnswers = respondent.raw_answers as Array<Record<string, unknown>>;
      const legaltext = rawAnswers.find(
        (r) => (r.question as Record<string, unknown>).question_type === "legaltext",
      )!;
      legaltext.answer = "no";
      (respondent.answers as Record<string, unknown>)["Autorização de contato"] = "Não aceito";
    });
    const res = await POST(jsonReq(TOKEN_RESPONDI, payload), reqCtx(TOKEN_RESPONDI));
    expect(res.status).toBe(200);
    const leadId = ((await res.json()) as { data: { lead_id: string } }).data.lead_id;

    const lead = rows(`select * from public.crm_leads where id = '${leadId}'`)[0]!;
    const cf = lead.custom_fields as Record<string, unknown>;
    expect(cf.classificacao_inicial_status).toBe("desqualificado");
    expect(cf.classificacao_inicial_motivo).toBe("sem_consentimento");

    const disqualified = rows(
      `select id from public.crm_lead_activities where lead_id = '${leadId}' and type = 'lead_disqualified'`,
    );
    expect(disqualified.length).toBe(1);
  });

  it("case 10b — form WITHOUT the authorization question: DOES NOT disqualify (no one asked ≠ said no)", async () => {
    const payload = respondiPayload("resp-int-sem-pergunta-0010b", "55 15988880018", "maria.exemplo+0018@example.com", (p) => {
      const respondent = p.respondent as Record<string, unknown>;
      respondent.raw_answers = (respondent.raw_answers as Array<Record<string, unknown>>).filter(
        (r) => (r.question as Record<string, unknown>).question_type !== "legaltext",
      );
      const answers = respondent.answers as Record<string, unknown>;
      for (const k of Object.keys(answers)) {
        if (/autoriza|aceito receber|consent/i.test(k)) delete answers[k];
      }
    });
    const res = await POST(jsonReq(TOKEN_RESPONDI, payload), reqCtx(TOKEN_RESPONDI));
    expect(res.status).toBe(200);
    const leadId = ((await res.json()) as { data: { lead_id: string } }).data.lead_id;

    const lead = rows(`select * from public.crm_leads where id = '${leadId}'`)[0]!;
    const cf = lead.custom_fields as Record<string, unknown>;
    expect(cf.classificacao_inicial_status).not.toBe("desqualificado");
    expect(cf.classificacao_inicial_motivo ?? null).not.toBe("sem_consentimento");



    const disqualified = rows(
      `select id from public.crm_lead_activities where lead_id = '${leadId}' and type = 'lead_disqualified'`,
    );
    expect(disqualified.length).toBe(0);
  });

  it("case 11 — second send with the SAME phone number but different name from the existing contact: human review, lead still created", async () => {
    const phoneLocal = "55 15988880011";
    const firstLocal = respondiPayload("resp-int-rev-a-0011", phoneLocal, "maria.exemplo+0011a@example.com");
    const res1 = await POST(jsonReq(TOKEN_RESPONDI, firstLocal), reqCtx(TOKEN_RESPONDI));
    expect(res1.status).toBe(200);

    const secondLocal = respondiPayload("resp-int-rev-b-0011", phoneLocal, "maria.exemplo+0011b@example.com", (p) => {
      const respondent = p.respondent as Record<string, unknown>;
      (respondent.answers as Record<string, unknown>)["Qual é o seu nome?"] = "Outra Pessoa Completamente Diferente";
      const rawAnswers = respondent.raw_answers as Array<Record<string, unknown>>;
      const nameAnswer = rawAnswers.find((r) => (r.question as Record<string, unknown>).question_type === "name")!;
      nameAnswer.answer = "Outra Pessoa Completamente Diferente";
    });
    const res2 = await POST(jsonReq(TOKEN_RESPONDI, secondLocal), reqCtx(TOKEN_RESPONDI));
    expect(res2.status).toBe(200);
    const leadId2 = ((await res2.json()) as { data: { lead_id: string } }).data.lead_id;

    const lead2 = rows(`select * from public.crm_leads where id = '${leadId2}'`)[0]!;
    const cf2 = lead2.custom_fields as Record<string, unknown>;
    expect(cf2.classificacao_inicial_status).toBe("revisao_humana");
    expect(cf2.classificacao_inicial_motivo).toBe("conflito_de_identidade");

    const reviewRows = rows(
      `select id from public.crm_lead_activities where lead_id = '${leadId2}' and type = 'lead_needs_review'`,
    );
    expect(reviewRows.length).toBe(1);
  });

  it("case 12 — no responder_score when sending: valid lead classifies as not_evaluated, never a guessed class", async () => {
    const payload = respondiPayload("resp-int-naoavaliado-0012", "55 15988880012", "maria.exemplo+0012@example.com", (p) => {
      const respondent = p.respondent as Record<string, unknown>;
      delete respondent.score;
      (respondent.answers as Record<string, unknown>)["Quanto sua empresa investe atualmente em marketing por mês?"] =
        "Até R$ 2 mil";
    });
    const res = await POST(jsonReq(TOKEN_RESPONDI, payload), reqCtx(TOKEN_RESPONDI));
    expect(res.status).toBe(200);
    const leadId = ((await res.json()) as { data: { lead_id: string } }).data.lead_id;

    const lead = rows(`select * from public.crm_leads where id = '${leadId}'`)[0]!;
    const cf = lead.custom_fields as Record<string, unknown>;
    expect(cf.classificacao_inicial_status).toBe("classificado");
    expect(cf.classificacao_inicial_classe).toBe("nao_avaliado");
    expect(cf.classificacao_inicial_percentual).toBeUndefined();



    const activityRows = rows(
      `select type from public.crm_lead_activities where lead_id = '${leadId}' and type in ('lead_disqualified', 'lead_needs_review')`,
    );
    expect(activityRows).toHaveLength(0);
  });

  it("case 13 — default fixture submission (score 55): classifies as B, and the class is visible in the lead", async () => {
    const payload = respondiPayload("resp-int-classe-b-0013", "55 15988880013", "maria.exemplo+0013@example.com", (p) => {
      const respondent = p.respondent as Record<string, unknown>;
      (respondent.answers as Record<string, unknown>)["Quanto sua empresa investe atualmente em marketing por mês?"] =
        "Até R$ 2 mil";
    });
    const res = await POST(jsonReq(TOKEN_RESPONDI, payload), reqCtx(TOKEN_RESPONDI));
    expect(res.status).toBe(200);
    const leadId = ((await res.json()) as { data: { lead_id: string } }).data.lead_id;

    const lead = rows(`select * from public.crm_leads where id = '${leadId}'`)[0]!;
    const cf = lead.custom_fields as Record<string, unknown>;
    expect(cf.classificacao_inicial_status).toBe("classificado");
    expect(cf.classificacao_inicial_classe).toBe("B");
    expect(cf.classificacao_inicial_percentual).toBe("55");
  });

  it("case 14 — name with spam sign: human review (suspect_spam), does not block lead creation", async () => {
    const payload = respondiPayload("resp-int-spam-0014", "55 15988880014", "maria.exemplo+0014@example.com", (p) => {
      const respondent = p.respondent as Record<string, unknown>;
      (respondent.answers as Record<string, unknown>)["Qual é o seu nome?"] = "aaaaaaaa";
      const rawAnswers = respondent.raw_answers as Array<Record<string, unknown>>;
      const nameAnswer = rawAnswers.find((r) => (r.question as Record<string, unknown>).question_type === "name")!;
      nameAnswer.answer = "aaaaaaaa";
    });
    const res = await POST(jsonReq(TOKEN_RESPONDI, payload), reqCtx(TOKEN_RESPONDI));
    expect(res.status).toBe(200);
    const leadId = ((await res.json()) as { data: { lead_id: string } }).data.lead_id;

    const lead = rows(`select * from public.crm_leads where id = '${leadId}'`)[0]!;
    const cf = lead.custom_fields as Record<string, unknown>;
    expect(cf.classificacao_inicial_status).toBe("revisao_humana");
    expect(cf.classificacao_inicial_motivo).toBe("spam_suspeito");

    const reviewRows = rows(
      `select id from public.crm_lead_activities where lead_id = '${leadId}' and type = 'lead_needs_review'`,
    );
    expect(reviewRows.length).toBe(1);
  });

  it("case 15 — current investment greater than the declared viable one: human review (incoherence_investment), lead remains eligible for the 1st contact", async () => {
    const payload = respondiPayload("resp-int-incoerencia-0015", "55 15988880015", "maria.exemplo+0015@example.com", (p) => {
      const respondent = p.respondent as Record<string, unknown>;
      const answers = respondent.answers as Record<string, unknown>;
      answers["Quanto sua empresa investe atualmente em marketing por mês?"] = "De R$ 10 mil a R$ 15 mil";
      answers[
        "Considerando estratégia, tecnologia, atendimento e mídia, qual faixa de investimento seria viável para sua empresa crescer?"
      ] = "Até R$ 2 mil";
    });
    const res = await POST(jsonReq(TOKEN_RESPONDI, payload), reqCtx(TOKEN_RESPONDI));
    expect(res.status).toBe(200);
    const leadId = ((await res.json()) as { data: { lead_id: string } }).data.lead_id;

    const lead = rows(`select * from public.crm_leads where id = '${leadId}'`)[0]!;
    const cf = lead.custom_fields as Record<string, unknown>;
    expect(cf.classificacao_inicial_status).toBe("revisao_humana");
    expect(cf.classificacao_inicial_motivo).toBe("incoerencia_investimento");

    const contact = rows(`select consent from public.contacts where id = '${lead.contact_id}'`)[0]!;
    const consent = contact.consent as { marketing: { granted_at: string | null } };
    expect(consent.marketing.granted_at).not.toBeNull();
  });
});

function rdStationEnvelope(opts: {
  name?: string | null;
  email?: string | null;
  mobilePhone?: string | null;
  celular?: string | null;
  eventUuid?: string | null;
  leadId?: string;
}) {
  const eventUuid = opts.eventUuid === undefined ? "22222222-2222-4222-8222-000000000001" : opts.eventUuid;
  const phoneLocal1 = opts.celular === undefined ? "+55 (11) 98888-7777" : opts.celular;
  const content: Record<string, unknown> = {
    event_type: "CONVERSION",
    identificador: "jardim-bela-aurora",
    conversion_identifier: "jardim-bela-aurora",
    conversion_url: "https://viver.example.com.br/jardim-bela-aurora",
    email_lead: opts.email === undefined ? "maria.rd@example.com" : opts.email,
    Nome: opts.name === undefined ? "Maria RD" : opts.name,
    Celular: phoneLocal1,
    phone_lead: null,
  };
  if (eventUuid) {
    content.__cdp__original_event = {
      event_uuid: eventUuid,
      event_batch_uuid: "33333333-3333-4333-8333-000000000001",
      event_type: "CONVERSION",
      event_family: "CDP",
    };
  }
  return {
    leads: [
      {
        id: opts.leadId ?? "5035951450",
        uuid: "11111111-1111-4111-8111-000000000001",
        name: opts.name === undefined ? "Maria RD" : opts.name,
        email: opts.email === undefined ? "maria.rd@example.com" : opts.email,
        phone: null,
        personal_phone: null,
        mobile_phone: opts.mobilePhone === undefined ? "+55 (11) 98888-7777" : opts.mobilePhone,
        lead_stage: "Lead",
        public_url: "http://app.rdstation.com.br/leads/public/11111111-1111-4111-8111-000000000001",
        number_conversions: "2",
        custom_fields: {},
        first_conversion: { content },
        last_conversion: { content },
      },
    ],
  };
}

describe("POST /api/v1/webhooks/in/[token] — RD Station (envelope leads[])", () => {
  it("rd 1 — real envelope: create contact + lead, name/phone/email from RD paths, external_id = rdstation:evt:*, rd_* metadata", async () => {
    const res = await POST(
      jsonReq(TOKEN_RDSTATION, rdStationEnvelope({ eventUuid: "aaaa0001-0000-4000-8000-000000000001", mobilePhone: "+55 (32) 9922-8971" })),
      reqCtx(TOKEN_RDSTATION),
    );
    expect(res.status).toBe(200);
    const leadId = ((await res.json()) as { data: { lead_id: string } }).data.lead_id;

    const lead = rows(`select * from public.crm_leads where id = '${leadId}'`)[0]!;
    expect(lead.source).toBe("webhook");
    expect(lead.organization_id).toBe(GOV_ORG);
    expect(lead.external_id).toBe("rdstation:evt:aaaa0001-0000-4000-8000-000000000001");
    expect(lead.title).toBe("Maria RD");
    const cf = lead.custom_fields as Record<string, unknown>;
    expect(cf.rd_lead_id).toBe("5035951450");
    expect(cf.rd_conversion_identifier).toBe("jardim-bela-aurora");
    expect(cf.rd_event_uuid).toBe("aaaa0001-0000-4000-8000-000000000001");

    const contact = rows(`select * from public.contacts where id = '${lead.contact_id}'`)[0]!;

    expect(contact.phone_number).toBe("+5532999228971");
    expect(contact.email).toBe("maria.rd@example.com");
  });

  it("rd 2 — EVEN event_uuid resent DOES NOT duplicate: 200 with existing lead", async () => {
    const payload = rdStationEnvelope({ eventUuid: "aaaa0002-0000-4000-8000-000000000002", leadId: "5035999002" });
    const first = await POST(jsonReq(TOKEN_RDSTATION, payload), reqCtx(TOKEN_RDSTATION));
    const firstId = ((await first.json()) as { data: { lead_id: string } }).data.lead_id;

    const second = await POST(jsonReq(TOKEN_RDSTATION, payload), reqCtx(TOKEN_RDSTATION));
    expect(second.status).toBe(200);
    const secondId = ((await second.json()) as { data: { lead_id: string } }).data.lead_id;
    expect(secondId).toBe(firstId);

    const count = rows(
      `select count(*)::int as n from public.crm_leads where organization_id = '${GOV_ORG}' and external_id = 'rdstation:evt:aaaa0002-0000-4000-8000-000000000002'`,
    )[0]!;
    expect(count.n).toBe(1);
  });

  it("rd 3 — without event_uuid: uses rdstation:lead:<id> as idempotence key", async () => {
    const payload = rdStationEnvelope({ eventUuid: null, leadId: "5035999003" });
    const res = await POST(jsonReq(TOKEN_RDSTATION, payload), reqCtx(TOKEN_RDSTATION));
    expect(res.status).toBe(200);
    const leadId = ((await res.json()) as { data: { lead_id: string } }).data.lead_id;
    const lead = rows(`select external_id from public.crm_leads where id = '${leadId}'`)[0]!;
    expect(lead.external_id).toBe("rdstation:lead:5035999003");
  });

  it("rd 4 — name + email and NO phone anywhere: create the contact with just email and connect the card (#3719)", async () => {
    const payload = rdStationEnvelope({
      eventUuid: "aaaa0004-0000-4000-8000-000000000004",
      leadId: "5035999004",
      mobilePhone: null,
      celular: null,
    });
    const res = await POST(jsonReq(TOKEN_RDSTATION, payload), reqCtx(TOKEN_RDSTATION));
    expect(res.status).toBe(200);
    const leadId = ((await res.json()) as { data: { lead_id: string } }).data.lead_id;
    const lead = rows(`select * from public.crm_leads where id = '${leadId}'`)[0]!;
    expect(lead.title).toBe("Maria RD");
    expect(lead.contact_id, "o card nasceu sem contato").not.toBeNull();
    const contactLocal = rows(`select * from public.contacts where id = '${lead.contact_id}'`)[0]!;
    expect(contactLocal.email_normalized).toBe("maria.rd@example.com");
  });

  it("rd 5 — no identity at all (name/email/phone number missing): 400 invalid_request, no lead", async () => {
    const payload = rdStationEnvelope({
      eventUuid: "aaaa0005-0000-4000-8000-000000000005",
      leadId: "5035999005",
      name: null,
      email: null,
      mobilePhone: null,
      celular: null,
    });
    const res = await POST(jsonReq(TOKEN_RDSTATION, payload), reqCtx(TOKEN_RDSTATION));
    expect(res.status).toBe(400);
    const n = rows(
      `select count(*)::int as n from public.crm_leads where organization_id = '${GOV_ORG}' and external_id = 'rdstation:evt:aaaa0005-0000-4000-8000-000000000005'`,
    )[0]!;
    expect(n.n).toBe(0);
  });

  it("rd 6 — isolation: SAME event_uuid in org A and org B creates TWO distinct leads", async () => {
    const uuid = "aaaa0006-0000-4000-8000-000000000006";
    const resLocal = await POST(
      jsonReq(TOKEN_RDSTATION, rdStationEnvelope({ eventUuid: uuid, leadId: "5035999006", email: "orga.rd@example.com" })),
      reqCtx(TOKEN_RDSTATION),
    );
    const resB = await POST(
      jsonReq(TOKEN_RDSTATION_B, rdStationEnvelope({ eventUuid: uuid, leadId: "5035999006", email: "orgb.rd@example.com" })),
      reqCtx(TOKEN_RDSTATION_B),
    );
    expect(resLocal.status).toBe(200);
    expect(resB.status).toBe(200);
    const id = ((await resLocal.json()) as { data: { lead_id: string } }).data.lead_id;
    const idB = ((await resB.json()) as { data: { lead_id: string } }).data.lead_id;
    expect(id).not.toBe(idB);
    const orgLocal = rows(`select organization_id from public.crm_leads where id = '${id}'`)[0]!;
    const orgB = rows(`select organization_id from public.crm_leads where id = '${idB}'`)[0]!;
    expect(orgLocal.organization_id).toBe(GOV_ORG);
    expect(orgB.organization_id).toBe(WHIN_ORG_B);
  });

  it("rd 7 — FLAT payload on the same endpoint keeps falling into the generic mapper (no regression)", async () => {
    const res = await POST(
      jsonReq(TOKEN_RDSTATION, { nome: "Flat No RD Source", telefone: "11955550007" }),
      reqCtx(TOKEN_RDSTATION),
    );
    expect(res.status).toBe(200);
    const leadId = ((await res.json()) as { data: { lead_id: string } }).data.lead_id;
    const lead = rows(`select external_id, title from public.crm_leads where id = '${leadId}'`)[0]!;
    expect(lead.title).toBe("Flat No RD Source");
    expect(lead.external_id).toBeNull();
  });

  it("the lead is born in the ORGANIZATION’s currency, and not in hard reais", async () => {
    const [org, pipeline, stage, source] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const token = `wh-in-euro-${org.slice(0, 8)}`;
    sql(`
      insert into public.organizations (id, slug, legal_name, display_name, currency)
        values ('${org}', 'gov-inv-whin-euro-${org.slice(0, 8)}', 'Euro', 'Euro', 'EUR');
      insert into public.crm_pipelines (id, organization_id, name, slug)
        values ('${pipeline}', '${org}', 'Funil', 'funil');
      insert into public.crm_stages (id, organization_id, pipeline_id, name, slug, position)
        values ('${stage}', '${org}', '${pipeline}', 'Novo', 'novo', 1000);
      insert into public.webhook_sources
        (id, organization_id, name, path_token, default_pipeline_id, default_stage_id)
        values ('${source}', '${org}', 'Landing PT', '${token}', '${pipeline}', '${stage}');
    `);
    const res = await POST(jsonReq(token, { nome: "Rita", telefone: "+351912345678" }), reqCtx(token));
    expect(res.status).toBe(200);
    const { data: date } = (await res.json()) as { data: { lead_id: string } };
    const lead = rows(`select currency, organization_id from public.crm_leads where id = '${date.lead_id}'`)[0]!;
    expect(lead.organization_id).toBe(org);
    expect(lead.currency).toBe("EUR");
  });
});

function elementorForm(over: Record<string, string> = {}): string {
  return new URLSearchParams({
    "form[id]": "57e8a20",
    "form[name]": "form conversao",
    "fields[name][id]": "name",
    "fields[name][type]": "text",
    "fields[name][title]": "Name",
    "fields[name][value]": "Maria Elementor",
    "fields[name][required]": "1",
    "fields[email][id]": "email",
    "fields[email][type]": "email",
    "fields[email][title]": "Email",
    "fields[email][value]": "maria.elementor@example.com",
    "fields[Telefone][id]": "Phone",
    "fields[Telefone][type]": "tel",
    "fields[Telefone][title]": "Phone",
    "fields[Telefone][value]": "11955550071",
    "fields[servico][id]": "servico",
    "fields[servico][type]": "select",
    "fields[servico][title]": "Selecione o serviço você precisa",
    "fields[servico][value]": "projeto_customizado",
    ...over,
  }).toString();
}

describe("POST /api/v1/webhooks/in/[token] — Elementor Pro (fields[id][value])", () => {
  it("Elementor 1 — actual sending: creates contact + lead in the SOURCE org, identity and extra fields in the brackets", async () => {
    const res = await POST(formReq(TOKEN_ELEMENTOR, elementorForm()), reqCtx(TOKEN_ELEMENTOR));
    expect(res.status).toBe(200);
    const leadId = ((await res.json()) as { data: { lead_id: string } }).data.lead_id;

    const lead = rows(`select * from public.crm_leads where id = '${leadId}'`)[0]!;
    expect(lead.organization_id).toBe(GOV_ORG);
    expect(lead.source).toBe("webhook");
    expect(lead.title).toBe("Maria Elementor");
    const cf = lead.custom_fields as Record<string, unknown>;
    expect(cf.servico).toBe("projeto_customizado");
    expect(cf.elementor_form_id).toBe("57e8a20");

    expect(Object.keys(cf).some((k) => k.startsWith("fields["))).toBe(false);

    const contact = rows(`select * from public.contacts where id = '${lead.contact_id}'`)[0]!;
    expect(contact.phone_number).toBe("+5511955550071");
    expect(contact.email).toBe("maria.elementor@example.com");
  });

  it("Elementor 2 — flat form-urlencoded with internal JetFormBuilder fields: generic, no __refer/__form_id in lead", async () => {
    const body = new URLSearchParams({
      nome: "Joana Jet",
      telefone: "11955550072",
      cidade: "Belo Horizonte",
      __refer: "jet-form-builder",
      __form_id: "123",
      __is_ajax: "1",
    }).toString();
    const res = await POST(formReq(TOKEN_ELEMENTOR, body), reqCtx(TOKEN_ELEMENTOR));
    expect(res.status).toBe(200);
    const leadId = ((await res.json()) as { data: { lead_id: string } }).data.lead_id;
    const lead = rows(`select title, custom_fields from public.crm_leads where id = '${leadId}'`)[0]!;
    expect(lead.title).toBe("Joana Jet");
    const cf = lead.custom_fields as Record<string, unknown>;
    expect(cf.cidade).toBe("Belo Horizonte");
    expect(cf).not.toHaveProperty("__refer");
    expect(cf).not.toHaveProperty("__form_id");
    expect(cf).not.toHaveProperty("__is_ajax");
  });
});
