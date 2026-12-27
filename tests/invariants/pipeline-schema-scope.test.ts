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

const ORG = "e5c07e00-0000-4000-8000-000000000001";
let agent = "";
let versionPublished = "";
let channel = "";

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'org-escopo-funil', 'Escopo LTDA', 'Escopo') on conflict (id) do nothing`,
    [ORG],
  );
  const { rows: a } = await pool.query<{ id: string }>(
    `insert into ai_agents (organization_id, name, kind, system_prompt, model)
     values ($1, 'Agente do escopo', 'mcp_agent', 'oi', 'claude-sonnet-4-6') returning id`,
    [ORG],
  );
  agent = a[0]!.id;


  const { rows: cs } = await pool.query<{ id: string }>(
    `insert into channel_sessions (organization_id, waha_session_name, display_name, webhook_secret_encrypted)
     values ($1, 'escopo-funil-session', 'Canal do escopo', decode('00','hex')) returning id`,
    [ORG],
  );
  const { rows: v } = await pool.query<{ id: string }>(
    `insert into ai_agent_versions
       (organization_id, agent_id, version_number, system_prompt, provider, model, channel_session_id, status, published_at)
     values ($1, $2, 1, 'oi', 'anthropic', 'claude-sonnet-4-6', $3, 'published', now()) returning id`,
    [ORG, agent, cs[0]!.id],
  );
  versionPublished = v[0]!.id;
  channel = cs[0]!.id;
});

afterAll(async () => {
  await pool.query("delete from organizations where id = $1", [ORG]);
  await pool.end();
});

describe("the column", () => {
  it("exists in the applied baseline — this is what the self-hoster receives", async () => {
    const { rows } = await pool.query<{ data_type: string; column_default: string | null }>(
      `select data_type, column_default from information_schema.columns
        where table_name = 'ai_agent_versions' and column_name = 'pipeline_ids'`,
    );
    expect(rows, "a 0125 não chegou ao apêndice do baseline").toHaveLength(1);
    expect(rows[0]!.data_type).toBe("ARRAY");
  });

  it("is born EMPTY — failure closed by the bank's DEFAULT, not by code", async () => {


    const { rows } = await pool.query<{ pipeline_ids: string[] }>(
      "select pipeline_ids from ai_agent_versions where id = $1",
      [versionPublished],
    );
    expect(rows[0]!.pipeline_ids).toEqual([]);
  });
});

describe("o trigger de imutabilidade", () => {
  it("COVERS the scope — permission does not change in a published version without becoming a new version", async () => {


    await expect(
      pool.query("update ai_agent_versions set pipeline_ids = $2 where id = $1", [
        versionPublished,
        ["aaaaaaaa-0000-4000-8000-000000000001"],
      ]),
    ).rejects.toThrow(/imutável|imutavel/i);
  });

  it("also covers the NINE columns he ignored — the freebie repair", async () => {
    const cases: Array<[string, unknown]> = [
      ["operator_enabled", true],
      ["operator_model", "claude-opus-4-7"],
      ["operator_tool_ids", ["crm_update_lead"]],
      ["cases_enabled", true],
      ["split_messages", true],
      ["split_max_chars", 500],
      ["multimodal_input", false],
      ["video_frames_enabled", true],
    ];
    for (const [column, value] of cases) {
      await expect(
        pool.query(`update ai_agent_versions set ${column} = $2 where id = $1`, [versionPublished, value]),
        `a coluna ${column} continua editável em versão publicada`,
      ).rejects.toThrow(/imutável|imutavel/i);
    }
  });

  it("DRAFT remains editable — otherwise no one configures anything", async () => {


    const { rows } = await pool.query<{ id: string }>(
      `insert into ai_agent_versions
         (organization_id, agent_id, version_number, system_prompt, provider, model, channel_session_id, status)
       values ($1, $2, 2, 'oi', 'anthropic', 'claude-sonnet-4-6', $3, 'draft') returning id`,
      [ORG, agent, channel],
    );
    await expect(
      pool.query("update ai_agent_versions set pipeline_ids = $2 where id = $1", [
        rows[0]!.id,
        ["aaaaaaaa-0000-4000-8000-000000000001"],
      ]),
    ).resolves.toBeDefined();
  });
});
