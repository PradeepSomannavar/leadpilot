import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

const ORG = "de1e7e00-0000-4000-8000-000000000001";
const ORG2 = "de1e7e00-0000-4000-8000-000000000002";

async function criarOrg(id: string, slug: string): Promise<void> {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, $2, 'Org Delete LTDA', 'Org Delete') on conflict (id) do nothing`,
    [id, slug],
  );
}

beforeAll(async () => {
  await criarOrg(ORG, "org-delete-1");
  await criarOrg(ORG2, "org-delete-2");
});

afterAll(async () => {
  await pool.query("delete from organizations where id = any($1)", [[ORG, ORG2]]);
  await pool.end();
});

describe("apagar uma ORGANIZAÇÃO", () => {
  it("a tabela usada no caso abaixo DISPARA audit — sem isto o caso não mede nada", async () => {
    const { rows } = await pool.query<{ n: string }>(
      `select count(*) as n from pg_trigger t join pg_class c on c.oid = t.tgrelid
        where not t.tgisinternal and t.tgfoid = 'fn_audit_log_row'::regproc
          and c.relname = 'ai_agents'`,
    );
    expect(Number(rows[0]!.n), "ai_agents precisa ter o trigger de audit").toBeGreaterThan(0);
  });

  it("funciona mesmo com filhos que emitem audit — era o defeito 1", async () => {
    const agenteOrfao = "de1e7e00-0000-4000-8000-0000000000e1";
    await pool.query(
      `insert into ai_agents (id, organization_id, name, kind, system_prompt, model)
       values ($1, $2, 'Agente do cascade', 'mcp_agent', 'oi', 'claude-sonnet-4-6')
       on conflict (id) do nothing`,
      [agenteOrfao, ORG],
    );
    const { rows: antes } = await pool.query<{ n: string }>(
      "select count(*) as n from ai_agents where organization_id = $1",
      [ORG],
    );
    expect(Number(antes[0]!.n), "controle: o filho que audita existe antes do delete").toBeGreaterThan(0);

    // O delete DIRETO da organização — sem apagar filhos à mão antes.
    await expect(pool.query("delete from organizations where id = $1", [ORG])).resolves.toBeDefined();

    const { rows: depois } = await pool.query<{ n: string }>(
      "select count(*) as n from organizations where id = $1",
      [ORG],
    );
    expect(depois[0]!.n).toBe("0");
  });
});

describe("apagar um AGENTE que já atendeu", () => {
  it("funciona, e o lead fica SEM dono em vez de meio-atribuído — era o defeito 2", async () => {
    const agente = "de1e7e00-0000-4000-8000-0000000000a1";
    const pipeline = "de1e7e00-0000-4000-8000-0000000000b1";
    const stage = "de1e7e00-0000-4000-8000-0000000000c2";
    const lead = "de1e7e00-0000-4000-8000-0000000000d1";

    await pool.query(
      `insert into ai_agents (id, organization_id, name, kind, system_prompt, model)
       values ($1, $2, 'Agente que atendeu', 'mcp_agent', 'oi', 'claude-sonnet-4-6')
       on conflict (id) do nothing`,
      [agente, ORG2],
    );
    await pool.query(
      `insert into crm_pipelines (id, organization_id, name, slug) values ($1, $2, 'Funil do delete', 'funil-do-delete')
       on conflict (id) do nothing`,
      [pipeline, ORG2],
    );
    await pool.query(
      `insert into crm_stages (id, organization_id, pipeline_id, name, slug, position)
       values ($1, $2, $3, 'Etapa', 'etapa-do-delete', 1) on conflict (id) do nothing`,
      [stage, ORG2, pipeline],
    );
    // O lead ATRIBUÍDO ao agente: `owner_kind='ai'` + `owner_agent_id` — o par
    // que `crm_leads_owner_kind_coherence` exige que ande junto.
    await pool.query(
      `insert into crm_leads (id, organization_id, pipeline_id, stage_id, title, owner_kind, owner_agent_id)
       values ($1, $2, $3, $4, 'Lead da IA', 'ai', $5) on conflict (id) do nothing`,
      [lead, ORG2, pipeline, stage, agente],
    );

    const { rows: antes } = await pool.query<{ owner_kind: string | null; owner_agent_id: string | null }>(
      "select owner_kind, owner_agent_id from crm_leads where id = $1",
      [lead],
    );
    expect(antes[0]!.owner_kind, "controle: o lead nasce atribuído à IA").toBe("ai");
    expect(antes[0]!.owner_agent_id).toBe(agente);

    // Antes da 0115: o SET NULL da FK zerava `owner_agent_id` e deixava
    // `owner_kind='ai'` — estado que o CHECK proíbe. O delete abortava.
    await expect(pool.query("delete from ai_agents where id = $1", [agente])).resolves.toBeDefined();

    const { rows: depois } = await pool.query<{ owner_kind: string | null; owner_agent_id: string | null }>(
      "select owner_kind, owner_agent_id from crm_leads where id = $1",
      [lead],
    );
    // O lead SOBREVIVE — apagar o agente não pode levar o negócio junto.
    expect(depois, "o lead não pode sumir com o agente").toHaveLength(1);
    // E fica coerente: sem dono nos DOIS campos, não meio-atribuído.
    expect(depois[0]!.owner_agent_id).toBeNull();
    expect(depois[0]!.owner_kind).toBeNull();
  });

  it("o CHECK continua VALENDO — o conserto não afrouxou o invariante", async () => {
    await expect(
      pool.query(
        `insert into crm_leads (organization_id, pipeline_id, stage_id, title, owner_kind, owner_agent_id)
         values ($1, $2, $3, 'Lead incoerente', 'ai', null)`,
        [ORG2, "de1e7e00-0000-4000-8000-0000000000b1", "de1e7e00-0000-4000-8000-0000000000c2"],
      ),
    ).rejects.toThrow(/owner_kind_coherence|violates check constraint/i);
  });
});
