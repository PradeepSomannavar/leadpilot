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
const ORG_2 = "de1e7e00-0000-4000-8000-000000000002";

async function createOrg(id: string, slug: string): Promise<void> {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, $2, 'Org Delete LTDA', 'Org Delete') on conflict (id) do nothing`,
    [id, slug],
  );
}

beforeAll(async () => {
  await createOrg(ORG, "org-delete-1");
  await createOrg(ORG_2, "org-delete-2");
});

afterAll(async () => {
  await pool.query("delete from organizations where id = any($1)", [[ORG, ORG_2]]);
  await pool.end();
});

describe("delete an ORGANIZATION", () => {
  it("the table used in the case below DISPARA audit — without this the case does not measure anything", async () => {
    const { rows } = await pool.query<{ n: string }>(
      `select count(*) as n from pg_trigger t join pg_class c on c.oid = t.tgrelid
        where not t.tgisinternal and t.tgfoid = 'fn_audit_log_row'::regproc
          and c.relname = 'ai_agents'`,
    );
    expect(Number(rows[0]!.n), "ai_agents precisa ter o trigger de audit").toBeGreaterThan(0);
  });

  it("works even with children that issue audit — it was defect 1", async () => {
    const agentOrphan = "de1e7e00-0000-4000-8000-0000000000e1";
    await pool.query(
      `insert into ai_agents (id, organization_id, name, kind, system_prompt, model)
       values ($1, $2, 'Agente do cascade', 'mcp_agent', 'oi', 'claude-sonnet-4-6')
       on conflict (id) do nothing`,
      [agentOrphan, ORG],
    );
    const { rows: before } = await pool.query<{ n: string }>(
      "select count(*) as n from ai_agents where organization_id = $1",
      [ORG],
    );
    expect(Number(before[0]!.n), "controle: o filho que audita existe antes do delete").toBeGreaterThan(0);


    await expect(pool.query("delete from organizations where id = $1", [ORG])).resolves.toBeDefined();

    const { rows: after } = await pool.query<{ n: string }>(
      "select count(*) as n from organizations where id = $1",
      [ORG],
    );
    expect(after[0]!.n).toBe("0");
  });
});

describe("delete an AGENT that has already served", () => {
  it("works, and the lead is UNOWNED instead of half-assigned — it was defect 2", async () => {
    const agent = "de1e7e00-0000-4000-8000-0000000000a1";
    const pipeline = "de1e7e00-0000-4000-8000-0000000000b1";
    const stage = "de1e7e00-0000-4000-8000-0000000000c2";
    const lead = "de1e7e00-0000-4000-8000-0000000000d1";

    await pool.query(
      `insert into ai_agents (id, organization_id, name, kind, system_prompt, model)
       values ($1, $2, 'Agente que atendeu', 'mcp_agent', 'oi', 'claude-sonnet-4-6')
       on conflict (id) do nothing`,
      [agent, ORG_2],
    );
    await pool.query(
      `insert into crm_pipelines (id, organization_id, name, slug) values ($1, $2, 'Funil do delete', 'funil-do-delete')
       on conflict (id) do nothing`,
      [pipeline, ORG_2],
    );
    await pool.query(
      `insert into crm_stages (id, organization_id, pipeline_id, name, slug, position)
       values ($1, $2, $3, 'Etapa', 'etapa-do-delete', 1) on conflict (id) do nothing`,
      [stage, ORG_2, pipeline],
    );


    await pool.query(
      `insert into crm_leads (id, organization_id, pipeline_id, stage_id, title, owner_kind, owner_agent_id)
       values ($1, $2, $3, $4, 'Lead da IA', 'ai', $5) on conflict (id) do nothing`,
      [lead, ORG_2, pipeline, stage, agent],
    );

    const { rows: before } = await pool.query<{ owner_kind: string | null; owner_agent_id: string | null }>(
      "select owner_kind, owner_agent_id from crm_leads where id = $1",
      [lead],
    );
    expect(before[0]!.owner_kind, "controle: o lead nasce atribuído à IA").toBe("ai");
    expect(before[0]!.owner_agent_id).toBe(agent);



    await expect(pool.query("delete from ai_agents where id = $1", [agent])).resolves.toBeDefined();

    const { rows: after } = await pool.query<{ owner_kind: string | null; owner_agent_id: string | null }>(
      "select owner_kind, owner_agent_id from crm_leads where id = $1",
      [lead],
    );

    expect(after, "o lead não pode sumir com o agente").toHaveLength(1);

    expect(after[0]!.owner_agent_id).toBeNull();
    expect(after[0]!.owner_kind).toBeNull();
  });

  it("the CHECK is still valid — the repair did not loosen the invariant", async () => {
    await expect(
      pool.query(
        `insert into crm_leads (organization_id, pipeline_id, stage_id, title, owner_kind, owner_agent_id)
         values ($1, $2, $3, 'Lead incoerente', 'ai', null)`,
        [ORG_2, "de1e7e00-0000-4000-8000-0000000000b1", "de1e7e00-0000-4000-8000-0000000000c2"],
      ),
    ).rejects.toThrow(/owner_kind_coherence|violates check constraint/i);
  });
});
