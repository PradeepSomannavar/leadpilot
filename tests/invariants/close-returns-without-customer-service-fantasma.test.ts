import { randomUUID } from "node:crypto";

import pg from "pg";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/impersonate/support", () => ({
  requireSupportWrite: async () => null,
  readSupportContext: async () => null,
}));
vi.mock("@/lib/auth/require-role", () => ({
  requireRole: async () => ({
    ok: true,
    user: { id: attendantOfTime(), idioma: "pt-BR" },
    org: { orgId: organizationOfTime(), role: "agent" },
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => customerOfSgbd() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => customerOfSgbd() }));

import { POST } from "@/app/api/v1/conversations/[id]/close/route";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 4,
});
pg.types.setTypeParser(20, (value) => (value === null ? null : Number(value)));
afterAll(() => pool.end());


let orgCurrent = "";
let attendantCurrent = "";
const organizationOfTime = () => orgCurrent;
const attendantOfTime = () => attendantCurrent;

type Response<T = unknown> = { data: T | null; error: { message: string; code?: string } | null };


function errorOfDatabase(err: unknown): { message: string; code?: string } {
  const e = err as { message?: string; code?: string };
  return { message: e?.message ?? "erro no banco", ...(e?.code ? { code: e.code } : {}) };
}

class Query {
  private modo: "select" | "update" | "insert" = "select";
  private colunas = "*";
  private retorno = "*";
  private dados: Record<string, unknown> | null = null;
  private filtros: string[] = [];
  private params: unknown[] = [];
  private ordenacao = "";
  private teto = "";

  constructor(private readonly tabela: string) {}

  select(columns = "*"): this {
    if (this.modo === "select") this.colunas = columns;
    else this.retorno = columns;
    return this;
  }

  insert(date: Record<string, unknown>): this {
    this.modo = "insert";
    this.dados = date;
    return this;
  }

  update(date: Record<string, unknown>): this {
    this.modo = "update";
    this.dados = date;
    return this;
  }

  eq(column: string, value: unknown): this {
    this.filtros.push(`${column} = $${this.params.length + 1}`);
    this.params.push(value);
    return this;
  }

  is(column: string, value: null): this {
    this.filtros.push(value === null ? `${column} is null` : `${column} is not null`);
    return this;
  }

  in(column: string, values: unknown[]): this {
    this.filtros.push(`${column} = any($${this.params.length + 1})`);
    this.params.push(values);
    return this;
  }

  order(column: string, options?: { ascending?: boolean }): this {
    this.ordenacao = ` order by ${column}${options?.ascending === false ? " desc" : ""}`;
    return this;
  }

  limit(n: number): this {
    this.teto = ` limit ${n}`;
    return this;
  }

  private where(): string {
    return this.filtros.length ? ` where ${this.filtros.join(" and ")}` : "";
  }

  private async executar(): Promise<Response<unknown>> {
    try {
      if (this.modo === "select") {
        const r = await pool.query(
          `select ${this.colunas} from public.${this.tabela}${this.where()}${this.ordenacao}${this.teto}`,
          this.params,
        );
        return { data: r.rows, error: null };
      }
      if (this.modo === "update") {
        const columns = Object.keys(this.dados!);
        const sets = columns.map((c, i) => `${c} = $${this.params.length + i + 1}`).join(", ");
        const r = await pool.query(
          `update public.${this.tabela} set ${sets}${this.where()} returning ${this.retorno}`,
          [...this.params, ...columns.map((c) => this.dados![c])],
        );
        return { data: r.rows, error: null };
      }
      const columns = Object.keys(this.dados!);
      const brand = columns.map((_, i) => `$${i + 1}`).join(", ");
      const r = await pool.query(
        `insert into public.${this.tabela} (${columns.join(", ")}) values (${brand})`,
        columns.map((c) => this.dados![c]),
      );
      return { data: r.rows, error: null };
    } catch (err) {
      return { data: null, error: errorOfDatabase(err) };
    }
  }

  async maybeSingle(): Promise<Response<unknown>> {
    const r = await this.executar();
    if (r.error) return r;
    const rowsLocal = (r.data ?? []) as unknown[];
    return { data: rowsLocal[0] ?? null, error: null };
  }

  async single(): Promise<Response<unknown>> {
    return this.maybeSingle();
  }

  then<R_1 = Response<unknown>, R_2 = never>(
    ok?: ((v: Response<unknown>) => R_1 | PromiseLike<R_1>) | null,
    failure?: ((e: unknown) => R_2 | PromiseLike<R_2>) | null,
  ): Promise<R_1 | R_2> {
    return this.executar().then(ok, failure);
  }
}


async function rpcOfSgbd(
  name: string,
  params: Record<string, unknown>,
): Promise<Response<unknown>> {
  const run = async (sql: string, values: unknown[]): Promise<Response<unknown[]>> => {
    try {
      const r = await pool.query(sql, values);
      return { data: r.rows, error: null };
    } catch (err) {
      return { data: null, error: errorOfDatabase(err) };
    }
  };
  switch (name) {
    case "fn_service_status": {
      const r = await run(
        "select * from public.fn_service_status($1::uuid, $2::uuid, $3::text, $4::bigint)",
        [params.p_org, params.p_conversation, params.p_status, params.p_expected],
      );
      return r.error ? r : { data: r.data?.[0] ?? null, error: null };
    }
    case "fn_conversation_assign":
      return run(
        "select * from public.fn_conversation_assign($1::uuid, $2::uuid, $3::uuid, $4::text, $5::uuid, $6::boolean)",
        [
          params.p_organization_id,
          params.p_conversation_id,
          params.p_to_user_id,
          params.p_reason,
          params.p_expected_assignee,
          params.p_enforce_expected,
        ],
      );
    case "fn_passagem_devolvida":
      return run("select public.fn_passagem_devolvida($1::uuid, $2::uuid)", [
        params.p_organization_id,
        params.p_conversation_id,
      ]);
    case "emit_event":
      return run(
        "select public.emit_event($1::text, $2::text, $3::uuid, $4::jsonb, $5::jsonb, $6::uuid)",
        [
          params.p_event_type,
          params.p_entity_kind,
          params.p_entity_id,
          JSON.stringify(params.p_payload ?? {}),
          JSON.stringify(params.p_metadata ?? {}),
          params.p_organization_id,
        ],
      );
    default:
      return { data: null, error: { message: `dublê: rpc não dublada ${name}` } };
  }
}

function customerOfSgbd(): unknown {
  return {
    from: (table: string) => new Query(table),
    rpc: (name: string, params: Record<string, unknown>) => rpcOfSgbd(name, params),
    auth: { getUser: async () => ({ data: { user: null }, error: null }) },
  };
}

interface Fixture {
  org: string;
  atendente: string;
  contato: string;
  conversa: string;
  demanda: string;

  revisao: number;

  iniciadoEm: Date;
}

let migalhasCreated = false;

beforeAll(async () => {
  if (migalhasCreated) return;
  migalhasCreated = true;
  await pool.query(`
    create table if not exists test_db.fechar_devolve_transicoes (
      id bigserial primary key,
      conversation_id uuid not null,
      status text not null,
      registrado_em timestamptz not null default clock_timestamp()
    );
    create or replace function test_db.fechar_devolve_loga_transicao()
    returns trigger language plpgsql as $fn$
    begin
      if new.status is distinct from old.status then
        insert into test_db.fechar_devolve_transicoes (conversation_id, status)
          values (new.id, new.status);
      end if;
      return null;
    end;
    $fn$;
    drop trigger if exists trg_fechar_devolve_loga_transicao on public.conversations;
    create trigger trg_fechar_devolve_loga_transicao
      after update of status on public.conversations
      for each row execute function test_db.fechar_devolve_loga_transicao();
  `);
});

async function fixture(): Promise<Fixture> {
  const org = randomUUID();
  const attendant = randomUUID();
  const contact = randomUUID();
  const session = randomUUID();
  const conversation = randomUUID();
  const request = randomUUID();
  orgCurrent = org;
  attendantCurrent = attendant;

  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
      values ($1, $2, 'Fechar Devolve', 'Fechar Devolve')`,
    [org, `fechar-devolve-${org.slice(0, 8)}`],
  );
  await pool.query("insert into auth.users (id, email) values ($1, $2)", [
    attendant,
    `atendente-${attendant}@invariant.test`,
  ]);
  await pool.query(
    `insert into user_organizations (organization_id, user_id, role, accepted_at)
      values ($1, $2, 'agent', now())`,
    [org, attendant],
  );
  await pool.query(
    `insert into contacts (id, organization_id, display_name, force_human, ai_opt_out)
      values ($1, $2, 'Cliente Travado', true, false)`,
    [contact, org],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
      values ($1, $2, $3, '\\x00'::bytea)`,
    [session, org, `fechar-devolve-${session.slice(0, 8)}`],
  );
  await pool.query(
    `insert into conversations (id, organization_id, contact_id, channel_session_id, status)
      values ($1, $2, $3, $4, 'open')`,
    [conversation, org, contact, session],
  );


  await pool.query("select id from public.fn_conversation_assign($1, $2, $3, 'claim', null, true)", [
    org,
    conversation,
    attendant,
  ]);
  await pool.query(
    `insert into demandas (id, organization_id, contact_id, origem, estado, dono_kind, dono_user_id, proximo_passo)
      values ($1, $2, $3, 'inbound', 'em_atendimento', 'humano', $4, 'Responder ao cliente')`,
    [request, org, contact, attendant],
  );
  await pool.query(
    `insert into demanda_conversas (organization_id, demanda_id, conversation_id, service_revision)
      values ($1, $2, $3, 7)`,
    [org, request, conversation],
  );
  await pool.query(
    `update conversations
        set current_demanda_id = $3,
            service_started_at = now() - interval '10 minutes',
            service_revision = 7,
            service_closed_at = null
      where id = $1 and organization_id = $2`,
    [conversation, org, request],
  );
  await pool.query("delete from test_db.fechar_devolve_transicoes where conversation_id = $1", [
    conversation,
  ]);

  const { rows } = await pool.query(
    `select service_revision::int as revisao, service_started_at as iniciado_em
       from conversations where id = $1`,
    [conversation],
  );
  return {
    org,
    atendente: attendant,
    contato: contact,
    conversa: conversation,
    demanda: request,
    revisao: rows[0].revisao as number,
    iniciadoEm: rows[0].iniciado_em as Date,
  };
}

interface StateConversation {
  status: string;
  service_revision: number;
  service_started_at: Date | null;
  service_closed_at: Date | null;
  current_demanda_id: string | null;
  assigned_to_user_id: string | null;
  assignee_kind: string | null;
}

async function state(f: Fixture): Promise<StateConversation> {
  const { rows } = await pool.query(
    `select status, service_revision::int as service_revision, service_started_at,
            service_closed_at, current_demanda_id, assigned_to_user_id, assignee_kind
       from conversations where id = $1 and organization_id = $2`,
    [f.conversa, f.org],
  );
  return rows[0] as StateConversation;
}

async function lockOfContact(f: Fixture): Promise<boolean> {
  const { rows } = await pool.query("select force_human from contacts where id = $1", [f.contato]);
  return rows[0].force_human as boolean;
}

async function transitions(f: Fixture): Promise<string[]> {
  const { rows } = await pool.query(
    "select status from test_db.fechar_devolve_transicoes where conversation_id = $1 order by id",
    [f.conversa],
  );
  return rows.map((r) => r.status as string);
}

type Body = { data: Record<string, unknown> & { devolucao?: { ok: boolean; motivo?: string } } };

async function close(
  f: Fixture,
  body: Record<string, unknown>,
): Promise<{ status: number; corpo: Body }> {
  const res = await POST(
    new NextRequest(`http://localhost/api/v1/conversations/${f.conversa}/close`, {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    }),
    { params: Promise.resolve({ id: f.conversa }) },
  );
  return { status: res.status, corpo: (await res.json()) as Body };
}

const STATE_IN_COURSE = { status: "claimed", assignee_kind: "user" };

describe("close with return to automatic in a conversation with a human owner", () => {
  it("the return is processed (owner released, contact lock cleared) and the conversation ends", async () => {
    const f = await fixture();
    const before = await state(f);
    expect(before).toMatchObject(STATE_IN_COURSE);
    expect(await lockOfContact(f)).toBe(true);

    const { status, corpo: body } = await close(f, {
      expected_revision: f.revisao,
      devolver_ao_automatico: true,
    });

    expect(status).toBe(200);
    expect(body.data.devolucao).toEqual({ ok: true });
    expect(body.data.status).toBe("closed");

    const after = await state(f);
    expect(after).toMatchObject({
      status: "closed",
      assigned_to_user_id: null,
      assignee_kind: "ai",
    });
    expect(await lockOfContact(f)).toBe(false);
  });

  it("only ONE service goes up: the review advances exactly 1", async () => {
    const f = await fixture();
    await close(f, { expected_revision: f.revisao, devolver_ao_automatico: true });

    const after = await state(f);
    expect(after.service_revision).toBe(f.revisao + 1);
  });

  it("the ongoing service is not re-recorded: `service_started_at` does not change", async () => {
    const f = await fixture();
    await close(f, { expected_revision: f.revisao, devolver_ao_automatico: true });

    const after = await state(f);
    expect(after.service_started_at?.toISOString()).toBe(f.iniciadoEm.toISOString());
    expect(after.service_closed_at).not.toBeNull();
  });

  it("the link with demand survives closure (`current_demanda_id` remains)", async () => {
    const f = await fixture();
    await close(f, { expected_revision: f.revisao, devolver_ao_automatico: true });

    const after = await state(f);
    expect(after.status, "o fechamento aconteceu nesta rodada").toBe("closed");
    expect(after.current_demanda_id).toBe(f.demanda);
  });

  it("the conversation never returns to `open` after closing, and closes ONCE", async () => {
    const f = await fixture();
    await close(f, { expected_revision: f.revisao, devolver_ao_automatico: true });

    const trace = await transitions(f);
    expect(trace.at(-1), "o rastro tem de terminar em closed").toBe("closed");
    expect(trace.filter((s) => s === "closed")).toHaveLength(1);
    expect(
      trace.slice(trace.indexOf("closed") + 1),
      "nada muda o status depois do fechamento — nem reabertura, nem re-fechamento",
    ).toEqual([]);
    expect(trace).toEqual(["open", "ai_handling", "closed"]);
  });

  it("guard: 'Keep with the team' returns nothing and closes the same way", async () => {
    const f = await fixture();
    const { status, corpo: body } = await close(f, {
      expected_revision: f.revisao,
      devolver_ao_automatico: false,
    });

    expect(status).toBe(200);
    expect(body.data.devolucao).toBeUndefined();

    const after = await state(f);
    expect(after.status).toBe("closed");
    expect(after.service_revision).toBe(f.revisao + 1);
    expect(after.service_started_at?.toISOString()).toBe(f.iniciadoEm.toISOString());
    expect(await lockOfContact(f)).toBe(true);
  });
});
