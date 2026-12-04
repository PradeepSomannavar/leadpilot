import { randomUUID } from "node:crypto";

import pg from "pg";
import { NextRequest } from "next/server";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/impersonate/support", () => ({
  requireSupportWrite: async () => null,
  readSupportContext: async () => null,
}));
vi.mock("@/lib/auth/require-role", () => ({
  requireRole: async () => ({
    ok: true,
    user: { id: "00000000-0000-4000-8000-000000000001", idioma: "pt-BR" },
    org: { orgId: organizationOfTime(), role: "manager" },
  }),
}));
vi.mock("@/lib/instalacao/modulos", () => ({ moduloLigado: async () => true }));
vi.mock("@/lib/audit", () => ({ audit: async () => undefined }));
vi.mock("@/lib/leads/activity-emitter", () => ({ emitLeadActivity: async () => ({ ok: true }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => customerOfSgbd() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => customerOfSgbd() }));

import { POST as criarFunil } from "@/app/api/v1/cold-call/route";
import { POST as registrarResultado } from "@/app/api/v1/cold-call/resultado/route";
import { ETAPAS_DO_COLD_CALL, MOTIVOS_DE_PERDA_DO_COLD_CALL, RESULTADOS } from "@/lib/cold-call/regras";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 4,
});
afterAll(() => pool.end());

let orgCurrent = "";
const organizationOfTime = () => orgCurrent;

type Response = { data: unknown; error: { message: string; code?: string } | null };


const EMBEDDOPIPELINE =
  "(select jsonb_build_object('settings', p.settings) from public.crm_pipelines p where p.id = crm_leads.pipeline_id) as crm_pipelines";


class Query {
  private modo: "select" | "update" | "insert" = "select";
  private colunas = "*";
  private retorno: string | null = null;
  private dados: Record<string, unknown> | Record<string, unknown>[] | null = null;
  private filtros: string[] = [];
  private params: unknown[] = [];
  private ordenacao = "";
  private teto = "";

  constructor(private readonly tabela: string) {}

  select(columns = "*"): this {
    const traduzidas = columns.replace("crm_pipelines(settings)", EMBEDDOPIPELINE);
    if (this.modo === "select") this.colunas = traduzidas;
    else this.retorno = traduzidas;
    return this;
  }

  insert(dateLocal: Record<string, unknown> | Record<string, unknown>[]): this {
    this.modo = "insert";
    this.dados = dateLocal;
    return this;
  }

  update(dateLocal: Record<string, unknown>): this {
    this.modo = "update";
    this.dados = dateLocal;
    return this;
  }

  eq(column: string, value: unknown): this {
    this.filtros.push(`${column} = $${this.params.length + 1}`);
    this.params.push(value);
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

  private async executar(): Promise<Response> {
    try {
      if (this.modo === "select") {
        const r = await pool.query(
          `select ${this.colunas} from public.${this.tabela}${this.where()}${this.ordenacao}${this.teto}`,
          this.params,
        );
        return { data: r.rows, error: null };
      }
      if (this.modo === "update") {
        const dateLocal = this.dados as Record<string, unknown>;
        const columns = Object.keys(dateLocal);
        const sets = columns.map((c, i) => `${c} = $${this.params.length + i + 1}`).join(", ");
        const r = await pool.query(
          `update public.${this.tabela} set ${sets}${this.where()} returning ${this.retorno ?? "*"}`,
          [...this.params, ...columns.map((c) => dateLocal[c])],
        );
        return { data: r.rows, error: null };
      }
      const rowsLocal = Array.isArray(this.dados) ? this.dados : [this.dados!];
      const columns = Object.keys(rowsLocal[0]!);
      const values: unknown[] = [];
      const tuplas = rowsLocal.map((row) => {
        const brands = columns.map((c) => {
          values.push(row[c]);
          return `$${values.length}`;
        });
        return `(${brands.join(", ")})`;
      });
      const r = await pool.query(
        `insert into public.${this.tabela} (${columns.join(", ")}) values ${tuplas.join(", ")} returning ${this.retorno ?? "*"}`,
        values,
      );
      return { data: r.rows, error: null };
    } catch (err) {
      const e = err as { message?: string; code?: string };
      return { data: null, error: { message: e?.message ?? "erro no banco", ...(e?.code ? { code: e.code } : {}) } };
    }
  }

  async maybeSingle(): Promise<Response> {
    const r = await this.executar();
    if (r.error) return r;
    return { data: (r.data as unknown[])[0] ?? null, error: null };
  }

  async single(): Promise<Response> {
    return this.maybeSingle();
  }

  then<R_1 = Response, R_2 = never>(
    ok?: ((v: Response) => R_1 | PromiseLike<R_1>) | null,
    failure?: ((e: unknown) => R_2 | PromiseLike<R_2>) | null,
  ): Promise<R_1 | R_2> {
    return this.executar().then(ok, failure);
  }
}

function customerOfSgbd(): unknown {
  return {
    from: (table: string) => new Query(table),
    rpc: async (name: string) => ({ data: null, error: { message: `dublê: rpc não dublada ${name}` } }),
    auth: { getUser: async () => ({ data: { user: null }, error: null }) },
  };
}

async function newOrganization(): Promise<string> {
  const org = randomUUID();
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, $2, 'Cold LTDA', 'Cold')`,
    [org, `cold-${org.slice(0, 8)}`],
  );
  orgCurrent = org;
  return org;
}


async function pipelineOld(org: string): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into crm_pipelines (organization_id, name, slug, position, settings)
     values ($1, 'Cold Call', $2, 100, $3) returning id`,
    [org, `cold-call-${org.slice(0, 8)}`, { cold_call: { ativo: true, roteiro: "" } }],
  );
  const pipeline = rows[0]!.id;
  for (const [i, e] of ETAPAS_DO_COLD_CALL.entries()) {
    await pool.query(
      `insert into crm_stages (organization_id, pipeline_id, name, slug, position, is_won, is_lost)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [org, pipeline, e.name, e.slug, (i + 1) * 1000, e.is_won, e.is_lost],
    );
  }
  return pipeline;
}

async function leadInQueue(org: string, pipeline: string): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into crm_leads (organization_id, pipeline_id, stage_id, title, status)
     select $1, $2, s.id, 'Padaria', 'open' from crm_stages s where s.pipeline_id = $2 and s.slug = 'na-fila'
     returning id`,
    [org, pipeline],
  );
  return rows[0]!.id;
}

async function record(leadId: string, result: string) {
  const response = await registrarResultado(
    new NextRequest("http://localhost/api/v1/cold-call/resultado", {
      method: "POST",
      body: JSON.stringify({ lead_id: leadId, resultado: result }),
      headers: { "content-type": "application/json" },
    }),
  );
  return { status: response.status, corpo: (await response.json()) as { error?: { code: string } } };
}

async function stateOfLead(leadId: string) {
  const { rows } = await pool.query<{ status: string; lost_reason: string | null; slug: string }>(
    `select l.status, l.lost_reason, s.slug from crm_leads l join crm_stages s on s.id = l.stage_id where l.id = $1`,
    [leadId],
  );
  return rows[0]!;
}

async function reasonsOfPipeline(pipeline: string): Promise<unknown[]> {
  const { rows } = await pool.query<{ lista: unknown[] | null }>(
    `select settings->'lost_reasons' as lista from crm_pipelines where id = $1`,
    [pipeline],
  );
  return rows[0]!.lista ?? [];
}

const THAT_ENCERRAM = (Object.keys(RESULTADOS) as (keyof typeof RESULTADOS)[]).filter(
  (r) => "perde" in RESULTADOS[r],
);

describe("Cold Call results that close the lead", () => {
  it("the list comes from the rules: three results end", () => {
    expect(THAT_ENCERRAM).toEqual(["sem_interesse", "numero_errado", "removido"]);
    expect(MOTIVOS_DE_PERDA_DO_COLD_CALL).toEqual(THAT_ENCERRAM.map((r) => RESULTADOS[r].rotulo));
  });

  it("the funnel is born with the reasons", async () => {
    await newOrganization();
    const created = await criarFunil();
    expect(created.status).toBe(201);
    const { data: date } = (await created.json()) as { data: { id: string } };
    expect(await reasonsOfPipeline(date.id)).toEqual(expect.arrayContaining([...MOTIVOS_DE_PERDA_DO_COLD_CALL]));
  });

  for (const result of THAT_ENCERRAM) {
    it(`newly created funnel: ${result} responds 200 and the lead leaves the queue`, async () => {
      const org = await newOrganization();
      const created = await criarFunil();
      const { data: date } = (await created.json()) as { data: { id: string } };
      const lead = await leadInQueue(org, date.id);

      const r = await record(lead, result);
      expect(r.corpo.error?.code).toBeUndefined();
      expect(r.status).toBe(200);
      expect(await stateOfLead(lead)).toEqual({ status: "lost", lost_reason: RESULTADOS[result].rotulo, slug: "perdido" });
    });

    it(`old funnel without the reasons: ${result} responds 200 and the lead leaves the queue`, async () => {
      const org = await newOrganization();
      const pipeline = await pipelineOld(org);
      const lead = await leadInQueue(org, pipeline);

      const r = await record(lead, result);
      expect(r.corpo.error?.code).toBeUndefined();
      expect(r.status).toBe(200);
      expect(await stateOfLead(lead)).toEqual({ status: "lost", lost_reason: RESULTADOS[result].rotulo, slug: "perdido" });
    });
  }

  it("old funnel: adding is idempotent and preserves what was already there", async () => {
    const org = await newOrganization();
    const pipeline = await pipelineOld(org);
    await pool.query(
      `update crm_pipelines set settings = settings || '{"lost_reasons": [{"label": "Sem orçamento", "categoria": "Cliente"}]}'::jsonb where id = $1`,
      [pipeline],
    );
    for (const result of THAT_ENCERRAM) {
      expect((await record(await leadInQueue(org, pipeline), result)).status).toBe(200);
    }
    expect(await reasonsOfPipeline(pipeline)).toEqual([
      { label: "No budget", categoria: "Client" },
      ...MOTIVOS_DE_PERDA_DO_COLD_CALL,
    ]);
  });

  it("common funnel does not gain reason: the route refuses before", async () => {
    const org = await newOrganization();
    const pipeline = await pipelineOld(org);
    await pool.query(`update crm_pipelines set settings = '{}'::jsonb where id = $1`, [pipeline]);
    const r = await record(await leadInQueue(org, pipeline), "removido");
    expect(r.status).toBe(422);
    expect(await reasonsOfPipeline(pipeline)).toEqual([]);
  });
});
