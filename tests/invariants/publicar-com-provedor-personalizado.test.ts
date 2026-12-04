import pg from "pg";
import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, it, expect } from "vitest";
import { seedGov } from "./gov-helpers";
import { replyFixture } from "../support/autonomia-fixture";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 5,
});

beforeAll(() => seedGov());
afterAll(() => pool.end());

const TEMPLATE_OF_ENDPOINT = "qwen3:14b";

async function draftCustom(template: string, withCredential = true) {
  const f = await replyFixture(pool);
  await pool.query("update ai_agents set published_version_id=null where id=$1", [f.agent]);
  await pool.query("delete from ai_agent_versions where agent_id=$1", [f.agent]);
  await pool.query("update channel_sessions set status='WORKING' where id=$1", [f.channel]);

  let credential: string | null = null;
  if (withCredential) {
    credential = randomUUID();
    await pool.query(
      `insert into ai_provider_credentials
         (id, organization_id, provider, label, api_key_encrypted, api_key_iv, api_key_tag,
          api_key_last4, validated_at, models_available, base_url)
       values ($1,$2,'custom','Ollama','\\x01'::bytea,'\\x02'::bytea,'\\x03'::bytea,
               '4242', now(), $3, 'https://ollama.example/v1')`,
      [credential, f.org, [TEMPLATE_OF_ENDPOINT, "llama3.1:8b"]],
    );
  }

  const version = randomUUID();
  await pool.query(
    `insert into ai_agent_versions
       (id,organization_id,agent_id,version_number,system_prompt,provider,model,credential_id,channel_session_id,status)
     values ($1,$2,$3,1,'Atenda quem chegar.','custom',$4,$5,$6,'draft')`,
    [version, f.org, f.agent, template, credential, f.channel],
  );
  return { ...f, version };
}

async function state(agent: string, version: string) {
  return (
    await pool.query(
      `select a.published_version_id, v.status
         from ai_agents a join ai_agent_versions v on v.id=$2
        where a.id=$1`,
      [agent, version],
    )
  ).rows[0] as { published_version_id: string | null; status: string };
}

it("the model that the endpoint returned in /models PUBLICA — was the one that responded model_not_found", async () => {
  const f = await draftCustom(TEMPLATE_OF_ENDPOINT);
  const published = (
    await pool.query("select * from fn_publish_ai_agent_version($1,$2,$3,false)", [
      f.org,
      f.agent,
      f.version,
    ])
  ).rows[0];
  expect(published.version_id).toBe(f.version);

  const after = await state(f.agent, f.version);
  expect(after.published_version_id).toBe(f.version);
  expect(after.status).toBe("published");
});

it("the model that the endpoint did NOT return remains rejected, and nothing is published", async () => {
  const f = await draftCustom("modelo-que-o-endpoint-nao-tem");
  await expect(
    pool.query("select * from fn_publish_ai_agent_version($1,$2,$3,false)", [
      f.org,
      f.agent,
      f.version,
    ]),
  ).rejects.toThrow("model_not_found");

  const after = await state(f.agent, f.version);
  expect(after.published_version_id).toBeNull();
  expect(after.status).toBe("draft");
});

it("`custom` without own credential is refused even with the declared platform key", async () => {
  const f = await draftCustom(TEMPLATE_OF_ENDPOINT, false);
  await expect(
    pool.query("select * from fn_publish_ai_agent_version($1,$2,$3,true)", [
      f.org,
      f.agent,
      f.version,
    ]),
  ).rejects.toThrow("model_not_found");
  expect((await state(f.agent, f.version)).published_version_id).toBeNull();
});

it("the `ai_models` catalog does not include a `custom` line — the list belongs to the company, not the installation", async () => {
  await draftCustom(TEMPLATE_OF_ENDPOINT);
  const n = (
    await pool.query("select count(*)::int as n from ai_models where provider='custom'")
  ).rows[0].n;
  expect(n).toBe(0);
});
