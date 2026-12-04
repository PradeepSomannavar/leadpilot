import pg from "pg";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

import { seedGov } from "./gov-helpers";
import { replyFixture } from "../support/autonomia-fixture";
import { loadAgentVersionConfig } from "@/lib/agent-engine/agent/agent-config";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 4,
});

beforeAll(() => seedGov());
afterAll(() => pool.end());

async function skillsOfVersion(id: string) {
  return (
    await pool.query<{ status: string; skill_names: string[] | null }>(
      "select status, skill_names from ai_agent_versions where id=$1",
      [id],
    )
  ).rows[0]!;
}

it("existing version is born with skill_names NULL and the engine loader reads it as 'all'", async () => {
  const f = await replyFixture(pool);
  expect(await skillsOfVersion(f.version)).toEqual({ status: "published", skill_names: null });
  const config = await loadAgentVersionConfig(pool, f.org, f.agent, f.version);
  expect(config?.skillNames).toBeNull();
});

it("PUBLISHED version refuses to change the list of skills, and the value remains the same", async () => {
  const f = await replyFixture(pool);
  await expect(
    pool.query("update ai_agent_versions set skill_names = '{agendamento}' where id = $1", [f.version]),
  ).rejects.toThrow(/imutável/);
  expect(await skillsOfVersion(f.version)).toEqual({ status: "published", skill_names: null });
});

it("draft with its own public list, and the loader returns the list", async () => {
  const f = await replyFixture(pool);
  await pool.query("update channel_sessions set status='WORKING' where id=$1", [f.channel]);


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

  await pool.query("update ai_agent_versions set skill_names = '{}' where id = $1", [draft]);
  await pool.query("update ai_agent_versions set skill_names = '{agendamento}' where id = $1", [draft]);
  await pool.query("select * from fn_publish_ai_agent_version($1,$2,$3,false)", [f.org, f.agent, draft]);

  expect(await skillsOfVersion(draft)).toEqual({ status: "published", skill_names: ["agendamento"] });
  const config = await loadAgentVersionConfig(pool, f.org, f.agent, draft);
  expect(config?.skillNames).toEqual(["agendamento"]);
});
