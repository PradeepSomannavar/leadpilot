import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { sincronizaEstagioDoAgente } from "@/lib/leads/agent-stage-sync";

import { pgComoSupabase } from "../pg-como-supabase";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 3,
});
const db = pgComoSupabase(pool);

const ORG = "7e707e00-0000-4000-8000-000000000001";
let contactInPipelineHis = "";
let contactInPipelineAlheio = "";
let pipelineHis = "";
let pipelineAlheio = "";


async function createPipeline(name: string, slug: string): Promise<{ id: string; primeira: string }> {
  const { rows: p } = await pool.query<{ id: string }>(
    `insert into crm_pipelines (organization_id, name, slug, position) values ($1, $2, $3, 100) returning id`,
    [ORG, name, slug],
  );
  const { rows: s1 } = await pool.query<{ id: string }>(
    `insert into crm_stages (organization_id, pipeline_id, name, slug, position, agent_stage_hint)
     values ($1, $2, 'Entrada', $3, 1, 'new') returning id`,
    [ORG, p[0]!.id, `entrada-${slug}`],
  );
  await pool.query(
    `insert into crm_stages (organization_id, pipeline_id, name, slug, position, agent_stage_hint)
     values ($1, $2, 'Qualificando', $3, 2, 'qualifying')`,
    [ORG, p[0]!.id, `qualif-${slug}`],
  );
  return { id: p[0]!.id, primeira: s1[0]!.id };
}

async function createContactWithDeal(name: string, pipeline: { id: string; primeira: string }): Promise<string> {
  const { rows: c } = await pool.query<{ id: string }>(
    `insert into contacts (organization_id, display_name, source) values ($1, $2, 'whatsapp') returning id`,
    [ORG, name],
  );
  await pool.query(
    `insert into crm_leads (organization_id, pipeline_id, stage_id, contact_id, title, status)
     values ($1, $2, $3, $4, $5, 'open')`,
    [ORG, pipeline.id, pipeline.primeira, c[0]!.id, `Negócio de ${name}`],
  );
  return c[0]!.id;
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'org-veto-escopo', 'Veto LTDA', 'Veto') on conflict (id) do nothing`,
    [ORG],
  );
  const his = await createPipeline("Suporte - IA", "suporte-ia");
  const alheio = await createPipeline("Comercial - Andrea", "comercial-andrea");
  pipelineHis = his.id;
  pipelineAlheio = alheio.id;
  contactInPipelineHis = await createContactWithDeal("Cliente do Suporte", his);
  contactInPipelineAlheio = await createContactWithDeal("Cliente da Andrea", alheio);
});

afterAll(async () => {
  await pool.query("delete from organizations where id = $1", [ORG]);
  await pool.end();
});

describe("the thing about a funnel that the assistant DOESN'T take care of", () => {
  it("control: the scenario has two funnels with mapped steps", async () => {


    const { rows } = await pool.query<{ n: string }>(
      "select count(*) as n from crm_stages where organization_id = $1 and agent_stage_hint is not null",
      [ORG],
    );
    expect(Number(rows[0]!.n)).toBe(4);
  });

  it("It is NOT moved, and the reason is `fora_do_escopo`", async () => {
    const r = await sincronizaEstagioDoAgente(db, {
      organizationId: ORG,
      contactId: contactInPipelineAlheio,
      passo: "qualifying",
      escopoDeFunis: [pipelineHis],
    });
    expect(r.moveu).toBe(false);
    expect(r.motivo).toBe("fora_do_escopo");
  });

  it("the reason is NOT `sem_negocio` — the business exists, what is missing is permission", async () => {
    const r = await sincronizaEstagioDoAgente(db, {
      organizationId: ORG,
      contactId: contactInPipelineAlheio,
      passo: "qualifying",
      escopoDeFunis: [pipelineHis],
    });
    expect(r.motivo).not.toBe("sem_negocio");
    expect(r.motivo).not.toBe("sem_mapeamento");

    expect(r.leadId).toBeTruthy();
  });

  it("with EMPTY scope the reason is the same, but the detail distinguishes the two cases", async () => {


    const r = await sincronizaEstagioDoAgente(db, {
      organizationId: ORG,
      contactId: contactInPipelineAlheio,
      passo: "qualifying",
      escopoDeFunis: [],
    });
    expect(r.motivo).toBe("fora_do_escopo");
    expect(r.detalhe).toMatch(/nenhum funil liberado/i);
  });
});

describe("the business of a funnel that he TAKES CARE OF", () => {
  it("continues to be moved — otherwise the gate would just be an expensive way to turn off the AI", async () => {
    const r = await sincronizaEstagioDoAgente(db, {
      organizationId: ORG,
      contactId: contactInPipelineHis,
      passo: "qualifying",
      escopoDeFunis: [pipelineHis],
    });
    expect(r.moveu, `esperava mover, veio ${JSON.stringify(r)}`).toBe(true);
    expect(r.stageName).toBe("Qualificando");
  });

  it("and the card STAYED in the new stage — the proof is the state, not the return", async () => {
    const { rows } = await pool.query<{ name: string }>(
      `select s.name from crm_leads l join crm_stages s on s.id = l.stage_id
        where l.organization_id = $1 and l.contact_id = $2`,
      [ORG, contactInPipelineHis],
    );
    expect(rows[0]!.name).toBe("Qualificando");
  });
});

describe("migration", () => {
  it("caller who does NOT inform scope continues as before", async () => {
    const { rows: c } = await pool.query<{ id: string }>(
      `insert into contacts (organization_id, display_name, source) values ($1, 'Sem Escopo', 'whatsapp') returning id`,
      [ORG],
    );
    const { rows: s } = await pool.query<{ id: string }>(
      "select id from crm_stages where pipeline_id = $1 and agent_stage_hint = 'new'",
      [pipelineAlheio],
    );
    await pool.query(
      `insert into crm_leads (organization_id, pipeline_id, stage_id, contact_id, title, status)
       values ($1, $2, $3, $4, 'Negócio legado', 'open')`,
      [ORG, pipelineAlheio, s[0]!.id, c[0]!.id],
    );

    const r = await sincronizaEstagioDoAgente(db, {
      organizationId: ORG,
      contactId: c[0]!.id,
      passo: "qualifying",

    });
    expect(r.moveu, "sem escopo informado, o comportamento antigo continua").toBe(true);
  });
});
