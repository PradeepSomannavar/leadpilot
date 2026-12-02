import pg from "pg";
import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, it, expect } from "vitest";
import { seedGov } from "./gov-helpers";
import { replyFixture } from "../support/autonomia-fixture";
import { loadPublishedAgentConfig } from "@/lib/agent-engine/agent/agent-config";
import { loadActiveRouter } from "@/lib/agent-engine/agent/router-config";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 5,
});

beforeAll(() => seedGov());
afterAll(() => pool.end());


async function specialistWithoutNumber(org: string) {
  const template = (
    await pool.query(
      "select model_id from ai_models where provider='anthropic' and deprecated_at is null order by model_id limit 1",
    )
  ).rows[0]?.model_id as string | undefined;
  expect(template, "catálogo `ai_models` sem modelo anthropic vivo no baseline").toBeTruthy();

  const agent = randomUUID();
  const version = randomUUID();
  await pool.query(
    "insert into ai_agents(id,organization_id,name,system_prompt) values($1,$2,$3,'Especialista.')",
    [agent, org, `Especialista ${agent}`],
  );
  await pool.query(
    `insert into ai_agent_versions
       (id,organization_id,agent_id,version_number,system_prompt,provider,model,channel_session_id,status)
     values ($1,$2,$3,1,'Especialista.','anthropic',$4,null,'draft')`,
    [version, org, agent, template],
  );
  return { agent, version };
}

async function member(org: string, router: string, agent: string) {
  await pool.query(
    "insert into ai_router_members(organization_id,router_id,agent_id,intent_name,intent_description) values($1,$2,$3,$4,'Intenção')",
    [org, router, agent, `intencao-${randomUUID()}`],
  );
}

it("published with the router inactive, the specialist is not chosen by number — whoever answers remains the channel agent", async () => {
  const f = await replyFixture(pool);
  await pool.query("update channel_sessions set status='WORKING' where id=$1", [f.channel]);
  const esp = await specialistWithoutNumber(f.org);
  const router = randomUUID();
  await pool.query(
    "insert into ai_routers(id,organization_id,name,channel_session_id,is_active) values($1,$2,$3,$4,false)",
    [router, f.org, `Roteador ${router}`, f.channel],
  );
  await member(f.org, router, esp.agent);

  const published = (
    await pool.query("select * from fn_publish_ai_agent_version($1,$2,$3,true)", [
      f.org,
      esp.agent,
      esp.version,
    ])
  ).rows[0];

  expect(published.version_id).toBe(esp.version);

  const ofNumber = await loadPublishedAgentConfig(pool, f.org, f.channel);
  expect(ofNumber?.agentId).toBe(f.agent);
  expect(await loadActiveRouter(pool, f.org, f.channel)).toBeNull();


  await pool.query("update ai_agents set archived_at=now() where id=$1", [f.agent]);
  expect(await loadPublishedAgentConfig(pool, f.org, f.channel)).toBeNull();
});

it("member of company A pointing to company B's router on a channel A does not publish", async () => {
  const a = await replyFixture(pool);
  const b = await replyFixture(pool);
  await pool.query("update channel_sessions set status='WORKING' where id=$1", [a.channel]);
  const esp = await specialistWithoutNumber(a.org);
  const routerOfB = randomUUID();
  await pool.query(
    "insert into ai_routers(id,organization_id,name,channel_session_id,is_active) values($1,$2,$3,$4,false)",
    [routerOfB, b.org, `Roteador ${routerOfB}`, a.channel],
  );
  await member(a.org, routerOfB, esp.agent);

  await expect(
    pool.query("select * from fn_publish_ai_agent_version($1,$2,$3,true)", [
      a.org,
      esp.agent,
      esp.version,
    ]),
  ).rejects.toThrow("channel_session_not_found");
  const after = (
    await pool.query(
      "select a.published_version_id, v.status from ai_agents a join ai_agent_versions v on v.id=$2 where a.id=$1",
      [esp.agent, esp.version],
    )
  ).rows[0];
  expect(after).toMatchObject({ published_version_id: null, status: "draft" });
});

it("member of company A pointing to company B's router with B's WORKING channel DOES NOT publish", async () => {
  const a = await replyFixture(pool);
  const b = await replyFixture(pool);
  await pool.query("update channel_sessions set status='WORKING' where id=$1", [b.channel]);
  const esp = await specialistWithoutNumber(a.org);
  const routerOfB = randomUUID();
  await pool.query(
    "insert into ai_routers(id,organization_id,name,channel_session_id,is_active) values($1,$2,$3,$4,false)",
    [routerOfB, b.org, `Roteador ${routerOfB}`, b.channel],
  );
  await member(a.org, routerOfB, esp.agent);

  await expect(
    pool.query("select * from fn_publish_ai_agent_version($1,$2,$3,true)", [
      a.org,
      esp.agent,
      esp.version,
    ]),
  ).rejects.toThrow("channel_session_not_found");
});
