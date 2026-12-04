import pg from "pg";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { seedGov } from "./gov-helpers";
import { replyFixture } from "../support/autonomia-fixture";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 5,
});

beforeAll(() => seedGov());
afterAll(() => pool.end());

const COLUMNS: Array<[string, unknown]> = [
  ["proposal_ai_draft_enabled", false],
  ["inbound_debounce_ms", 5000],
  ["reply_min_interval_ms", 30000],
];

async function row(id: string) {
  return (
    await pool.query(
      "select status, proposal_ai_draft_enabled, inbound_debounce_ms from ai_agent_versions where id=$1",
      [id],
    )
  ).rows[0] as { status: string; proposal_ai_draft_enabled: boolean; inbound_debounce_ms: number | null };
}

it.each(COLUMNS)("%s does not change in a PUBLISHED version", async (column, value) => {
  const f = await replyFixture(pool);
  const before = await row(f.version);
  expect(before.status).toBe("published");

  await expect(
    pool.query(`update ai_agent_versions set ${column} = $2 where id = $1`, [f.version, value]),
  ).rejects.toThrow(/imutável/);

  expect(await row(f.version)).toEqual(before);
});

it("the new version path continues: draft with the new values is published, and the previous one becomes superseded", async () => {
  const f = await replyFixture(pool);
  await pool.query("update channel_sessions set status='WORKING' where id=$1", [f.channel]);
  await pool.query("update ai_agents set published_version_id=$2 where id=$1", [f.agent, f.version]);

  const credential = randomUUID();
  await pool.query(
    `insert into ai_provider_credentials
       (id, organization_id, provider, label, api_key_encrypted, api_key_iv, api_key_tag,
        api_key_last4, validated_at, models_available, base_url)
     values ($1,$2,'custom','Ollama','\\x01'::bytea,'\\x02'::bytea,'\\x03'::bytea,
             '4242', now(), $3, 'https://ollama.example/v1')`,
    [credential, f.org, ["qwen3:14b"]],
  );

  const draft = randomUUID();
  await pool.query(
    `insert into ai_agent_versions
       (id,organization_id,agent_id,version_number,system_prompt,provider,model,credential_id,channel_session_id,status)
     values ($1,$2,$3,2,'Atenda quem chegar.','custom','qwen3:14b',$4,$5,'draft')`,
    [draft, f.org, f.agent, credential, f.channel],
  );

  for (const [column, value] of COLUMNS) {
    await pool.query(`update ai_agent_versions set ${column} = $2 where id = $1`, [draft, value]);
  }

  await pool.query("select * from fn_publish_ai_agent_version($1,$2,$3,false)", [
    f.org,
    f.agent,
    draft,
  ]);

  expect(await row(draft)).toEqual({
    status: "published",
    proposal_ai_draft_enabled: false,
    inbound_debounce_ms: 5000,
  });
  expect((await row(f.version)).status).toBe("superseded");
});
