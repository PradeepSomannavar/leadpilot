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

const ORG = "a5500000-0000-4000-8000-000000000001";
const ORG_B = "a5500000-0000-4000-8000-000000000002";
const SESSION = "a5500000-0000-4000-8000-000000000010";
const SESSION_B = "a5500000-0000-4000-8000-000000000011";
const AGENT = "a5500000-0000-4000-8000-000000000020";
const AGENT_NEIGHBOR = "a5500000-0000-4000-8000-000000000021";
const AGENT_ORG_B = "a5500000-0000-4000-8000-000000000022";
const VERSION = "a5500000-0000-4000-8000-000000000030";


interface RunFalse {
  id: string;
  agentId: string;
  orgId: string;
  diasAtras: number;
  dryRun?: boolean;
  chamadas: Array<{ tool: string; ok: boolean }>;
}

const RUNS: RunFalse[] = [
  {
    id: "a5500000-0000-4000-8000-000000000100",
    agentId: AGENT, orgId: ORG, diasAtras: 1,
    chamadas: [
      { tool: "crm_get_lead", ok: true },
      { tool: "crm_get_lead", ok: true },
      { tool: "crm_move_lead_stage", ok: false },
    ],
  },
  {
    id: "a5500000-0000-4000-8000-000000000101",
    agentId: AGENT, orgId: ORG, diasAtras: 2, dryRun: true,
    chamadas: [
      { tool: "crm_get_lead", ok: true },
      { tool: "crm_move_lead_stage", ok: false },
    ],
  },
  {

    id: "a5500000-0000-4000-8000-000000000102",
    agentId: AGENT, orgId: ORG, diasAtras: 40,
    chamadas: [{ tool: "crm_get_lead", ok: true }],
  },
  {

    id: "a5500000-0000-4000-8000-000000000103",
    agentId: AGENT_NEIGHBOR, orgId: ORG, diasAtras: 1,
    chamadas: [{ tool: "crm_get_lead", ok: true }, { tool: "crm_get_lead", ok: true }],
  },
  {

    id: "a5500000-0000-4000-8000-000000000104",
    agentId: AGENT_ORG_B, orgId: ORG_B, diasAtras: 1,
    chamadas: [{ tool: "crm_get_lead", ok: true }],
  },
];

async function seedOrg(orgId: string, slug: string, sessionId: string): Promise<void> {


  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, $2, $3, $4) on conflict (id) do nothing`,
    [orgId, slug, slug, slug],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1, $2, $3, 'WORKING', '\\x00'::bytea) on conflict (id) do nothing`,
    [sessionId, orgId, `uso-cap-${slug}`],
  );
}

async function seedAgent(id: string, orgId: string, name: string): Promise<void> {
  await pool.query(
    `insert into ai_agents (id, organization_id, name, system_prompt)
     values ($1, $2, $3, 'system') on conflict (id) do nothing`,
    [id, orgId, name],
  );
}

beforeAll(async () => {
  await seedOrg(ORG, "uso-cap-a", SESSION);
  await seedOrg(ORG_B, "uso-cap-b", SESSION_B);
  await seedAgent(AGENT, ORG, "Agente observado");
  await seedAgent(AGENT_NEIGHBOR, ORG, "Agente vizinho");
  await seedAgent(AGENT_ORG_B, ORG_B, "Agente de outro tenant");

  const VERSION_BY_AGENT = new Map<string, string>([
    [AGENT, VERSION],
    [AGENT_NEIGHBOR, "a5500000-0000-4000-8000-000000000031"],
    [AGENT_ORG_B, "a5500000-0000-4000-8000-000000000032"],
  ]);
  for (const [agentId, versionId] of VERSION_BY_AGENT) {
    const orgOfAgent = agentId === AGENT_ORG_B ? ORG_B : ORG;
    const sessionOfAgent = agentId === AGENT_ORG_B ? SESSION_B : SESSION;
    await pool.query(
      `insert into ai_agent_versions
         (id, organization_id, agent_id, version_number, system_prompt, provider, model, channel_session_id, status, tool_ids)
       values ($1, $2, $3, 1, 'system', 'anthropic', 'claude-sonnet-4-6', $4, 'published',
               array['crm_get_lead','crm_move_lead_stage','crm_list_leads'])
       on conflict (id) do nothing`,
      [versionId, orgOfAgent, agentId, sessionOfAgent],
    );
  }

  for (const run of RUNS) {
    await pool.query(
      `insert into ai_agent_runs
         (id, organization_id, agent_id, agent_version_id, status, is_dry_run, started_at)
       values ($1, $2, $3, $4, 'completed', $5, now() - ($6 || ' days')::interval)
       on conflict (id) do nothing`,
      [
        run.id,
        run.orgId,
        run.agentId,
        VERSION_BY_AGENT.get(run.agentId)!,
        run.dryRun ?? false,
        String(run.diasAtras),
      ],
    );

    for (const call of run.chamadas) {

      await pool.query(
        `insert into api_audit_log
           (organization_id, action, resource_type, resource_id, request_id, metadata, created_at)
         values ($1, 'mcp.tool_called', 'mcp_tool', null, $2, $3::jsonb,
                 now() - ($4 || ' days')::interval)`,
        [
          run.orgId,
          run.id,
          JSON.stringify({ tool_name: call.tool, success: call.ok, duration_ms: 5 }),
          String(run.diasAtras),
        ],
      );
    }
  }


  await pool.query(
    `insert into api_audit_log
       (organization_id, action, resource_type, request_id, metadata, created_at)
     values ($1, 'ai.handoff_triggered', 'conversation', $2, '{"tool_name":"crm_get_lead"}'::jsonb, now())`,
    [ORG, RUNS[0]!.id],
  );
});

afterAll(async () => {
  await pool.query(`delete from api_audit_log where organization_id = any($1::uuid[])`, [
    [ORG, ORG_B],
  ]);
  await pool.query(`delete from ai_agent_runs where organization_id = any($1::uuid[])`, [
    [ORG, ORG_B],
  ]);
  await pool.query(`delete from ai_agent_versions where organization_id = any($1::uuid[])`, [
    [ORG, ORG_B],
  ]);
  await pool.query(`delete from ai_agents where organization_id = any($1::uuid[])`, [
    [ORG, ORG_B],
  ]);
  await pool.end();
});

async function use(orgId: string, agentId: string, days: number) {
  const { rows } = await pool.query(
    `select tool_name, total, falhas, em_teste, ultima_vez
       from fn_agent_tool_usage($1::uuid, $2::uuid, now() - ($3 || ' days')::interval)
      order by tool_name`,
    [orgId, agentId, String(days)],
  );
  return rows as Array<{
    tool_name: string;
    total: string;
    falhas: string;
    em_teste: string;
    ultima_vez: string;
  }>;
}

describe("fn_agent_tool_usage", () => {
  it("counts usage, failure and test execution by capacity", async () => {
    const rowsLocal = await use(ORG, AGENT, 7);
    const byName = new Map(rowsLocal.map((l) => [l.tool_name, l]));


    expect(byName.get("crm_get_lead")).toMatchObject({
      total: "3",
      falhas: "0",
      em_teste: "1",
    });


    expect(byName.get("crm_move_lead_stage")).toMatchObject({
      total: "2",
      falhas: "2",
      em_teste: "1",
    });
  });

  it("does not count a call from another agent from the SAME organization", async () => {


    const rowsLocal = await use(ORG, AGENT, 7);
    expect(rowsLocal.find((l) => l.tool_name === "crm_get_lead")!.total).toBe("3");

    const ofNeighbor = await use(ORG, AGENT_NEIGHBOR, 7);
    expect(ofNeighbor.find((l) => l.tool_name === "crm_get_lead")!.total).toBe("2");
  });

  it("does not count calls from another organization", async () => {
    const rowsLocal = await use(ORG_B, AGENT_ORG_B, 7);
    expect(rowsLocal.find((l) => l.tool_name === "crm_get_lead")!.total).toBe("1");



    expect(await use(ORG_B, AGENT, 7)).toEqual([]);
  });

  it("the window cuts to the beginning of execution", async () => {
    const windowShort = await use(ORG, AGENT, 7);
    const windowLong = await use(ORG, AGENT, 90);
    expect(windowShort.find((l) => l.tool_name === "crm_get_lead")!.total).toBe("3");

    expect(windowLong.find((l) => l.tool_name === "crm_get_lead")!.total).toBe("4");
  });

  it("audit of another action does not become capacity use", async () => {


    const rowsLocal = await use(ORG, AGENT, 7);
    const total = rowsLocal.reduce((acc, l) => acc + Number(l.total), 0);
    expect(total).toBe(5);
  });

  it("agent without any execution returns empty list, not error", async () => {
    const withoutUse = "a5500000-0000-4000-8000-0000000000ff";
    await seedAgent(withoutUse, ORG, "Agente recém-criado");
    expect(await use(ORG, withoutUse, 30)).toEqual([]);
  });
});
