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

async function draftWithoutNumber() {
  const f = await replyFixture(pool);
  await pool.query("update ai_agents set published_version_id=null where id=$1", [f.agent]);
  await pool.query("delete from ai_agent_versions where agent_id=$1", [f.agent]);

  const template = (
    await pool.query(
      "select model_id from ai_models where provider='anthropic' and deprecated_at is null order by model_id limit 1",
    )
  ).rows[0]?.model_id as string | undefined;
  expect(template, "catálogo `ai_models` sem modelo anthropic vivo no baseline").toBeTruthy();

  const version = randomUUID();
  await pool.query(
    `insert into ai_agent_versions
       (id,organization_id,agent_id,version_number,system_prompt,provider,model,channel_session_id,status)
     values ($1,$2,$3,1,'Atenda quem chegar.','anthropic',$4,null,'draft')`,
    [version, f.org, f.agent, template],
  );
  return { ...f, version, modelo: template };
}

it("the draft ENTER with a blank number — this was what `not null` prevented", async () => {
  const f = await draftWithoutNumber();
  const row = (
    await pool.query(
      "select status, channel_session_id, system_prompt from ai_agent_versions where id=$1",
      [f.version],
    )
  ).rows[0];
  expect(row.channel_session_id).toBeNull();
  expect(row.status).toBe("draft");


  expect(row.system_prompt).toBe("Atenda quem chegar.");
});

it("publishing without a number is REFUSED, and the agent does not have a published version", async () => {
  const f = await draftWithoutNumber();
  await expect(
    pool.query("select * from fn_publish_ai_agent_version($1,$2,$3,true)", [
      f.org,
      f.agent,
      f.version,
    ]),
  ).rejects.toThrow("channel_session_not_found");

  const after = (
    await pool.query(
      `select a.published_version_id, v.status
         from ai_agents a join ai_agent_versions v on v.id=$2
        where a.id=$1`,
      [f.agent, f.version],
    )
  ).rows[0];
  expect(after.published_version_id).toBeNull();
  expect(after.status).toBe("draft");
});

it("chosen the number and connected, the SAME public version — the draft is waiting, not alley", async () => {
  const f = await draftWithoutNumber();
  await pool.query("update channel_sessions set status='WORKING' where id=$1", [f.channel]);
  await pool.query("update ai_agent_versions set channel_session_id=$2 where id=$1", [
    f.version,
    f.channel,
  ]);

  const published = (
    await pool.query("select * from fn_publish_ai_agent_version($1,$2,$3,true)", [
      f.org,
      f.agent,
      f.version,
    ])
  ).rows[0];
  expect(published.version_id).toBe(f.version);

  const after = (
    await pool.query(
      `select a.published_version_id, v.status
         from ai_agents a join ai_agent_versions v on v.id=$2
        where a.id=$1`,
      [f.agent, f.version],
    )
  ).rows[0];
  expect(after.published_version_id).toBe(f.version);
  expect(after.status).toBe("published");
});

it("allows publishing a specialist connected to the inactive router on the WORKING channel, without its own number", async () => {
  const f = await draftWithoutNumber();
  await pool.query("update channel_sessions set status='WORKING' where id=$1", [f.channel]);
  const router = randomUUID();
  await pool.query(
    "insert into ai_routers(id,organization_id,name,channel_session_id,is_active) values($1,$2,'Squad', $3,false)",
    [router, f.org, f.channel],
  );
  await pool.query(
    "insert into ai_router_members(organization_id,router_id,agent_id,intent_name,intent_description) values($1,$2,$3,'refin','Refinanciamento')",
    [f.org, router, f.agent],
  );
  const result = (await pool.query(
    "select * from fn_publish_ai_agent_version($1,$2,$3,true)",
    [f.org, f.agent, f.version],
  )).rows[0];
  expect(result.version_id).toBe(f.version);
  expect((await pool.query(
    "select channel_session_id,status from ai_agent_versions where id=$1",
    [f.version],
  )).rows[0]).toMatchObject({ channel_session_id: null, status: "published" });
  expect((await pool.query("select is_active from ai_routers where id=$1", [router])).rows[0].is_active)
    .toBe(false);
});

it("does not publish router member whose channel is disconnected", async () => {
  const f = await draftWithoutNumber();
  await pool.query("update channel_sessions set status='STOPPED' where id=$1", [f.channel]);
  const router = randomUUID();
  await pool.query(
    "insert into ai_routers(id,organization_id,name,channel_session_id,is_active) values($1,$2,'Squad desligado',$3,false)",
    [router, f.org, f.channel],
  );
  await pool.query(
    "insert into ai_router_members(organization_id,router_id,agent_id,intent_name,intent_description) values($1,$2,$3,'port','Portabilidade')",
    [f.org, router, f.agent],
  );
  await expect(pool.query(
    "select * from fn_publish_ai_agent_version($1,$2,$3,true)",
    [f.org, f.agent, f.version],
  )).rejects.toThrow("channel_session_offline");
});
