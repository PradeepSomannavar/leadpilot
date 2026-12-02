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

const PROVIDER = "openai-assinatura";
const TEMPLATE_OF_ACCOUNT = "gpt-modelo-so-desta-conta";

async function credentialOfSignature(org: string, templates: string[]) {
  const id = randomUUID();
  await pool.query(
    `insert into ai_provider_credentials
       (id, organization_id, provider, label, api_key_encrypted, api_key_iv, api_key_tag,
        api_key_last4, validated_at, models_available)
     values ($1,$2,$3,'Assinatura do ChatGPT','\\x01'::bytea,'\\x02'::bytea,'\\x03'::bytea,
             '4242', now(), $4)`,
    [id, org, PROVIDER, templates],
  );
  return id;
}


async function draft(template: string, credentialLocal: (org: string) => Promise<string | null>) {
  const f = await replyFixture(pool);
  await pool.query("update ai_agents set published_version_id=null where id=$1", [f.agent]);
  await pool.query("delete from ai_agent_versions where agent_id=$1", [f.agent]);
  await pool.query("update channel_sessions set status='WORKING' where id=$1", [f.channel]);
  const credential = await credentialLocal(f.org);
  const version = randomUUID();
  await pool.query(
    `insert into ai_agent_versions
       (id,organization_id,agent_id,version_number,system_prompt,provider,model,credential_id,channel_session_id,status)
     values ($1,$2,$3,1,'Atenda quem chegar.',$4,$5,$6,$7,'draft')`,
    [version, f.org, f.agent, PROVIDER, template, credential, f.channel],
  );
  return { ...f, version };
}

function publish(f: { org: string; agent: string; version: string }, platform = false) {
  return pool.query("select * from fn_publish_ai_agent_version($1,$2,$3,$4)", [
    f.org,
    f.agent,
    f.version,
    platform,
  ]);
}

async function published(agent: string): Promise<string | null> {
  return (await pool.query("select published_version_id from ai_agents where id=$1", [agent])).rows[0]
    .published_version_id;
}

it("the model that the company account lists PUBLISHES", async () => {
  const f = await draft(TEMPLATE_OF_ACCOUNT, (org) => credentialOfSignature(org, [TEMPLATE_OF_ACCOUNT]));
  const r = (await publish(f)).rows[0];
  expect(r.version_id).toBe(f.version);
  expect(await published(f.agent)).toBe(f.version);
});

it("the model that only ANOTHER company's account lists is declined", async () => {
  const other = await replyFixture(pool);
  await credentialOfSignature(other.org, [TEMPLATE_OF_ACCOUNT]);
  const f = await draft(TEMPLATE_OF_ACCOUNT, (org) => credentialOfSignature(org, ["outro-modelo"]));
  await expect(publish(f)).rejects.toThrow("model_not_found");
  expect(await published(f.agent)).toBeNull();
});

it("version pointing to ANOTHER company's credential is rejected, even with the model in their list", async () => {
  const other = await replyFixture(pool);
  const alheia = await credentialOfSignature(other.org, [TEMPLATE_OF_ACCOUNT]);
  const f = await draft(TEMPLATE_OF_ACCOUNT, async () => alheia);
  await expect(publish(f)).rejects.toThrow("credential_not_found");
  expect(await published(f.agent)).toBeNull();
});

it("without your own credential is refused, even with the declared platform key", async () => {
  const f = await draft(TEMPLATE_OF_ACCOUNT, async () => null);
  await expect(publish(f, true)).rejects.toThrow("model_not_found");
  expect(await published(f.agent)).toBeNull();
});

it("the global catalog `ai_models` does not have a signature line", async () => {
  await draft(TEMPLATE_OF_ACCOUNT, (org) => credentialOfSignature(org, [TEMPLATE_OF_ACCOUNT]));
  const n = (await pool.query("select count(*)::int as n from ai_models where provider=$1", [PROVIDER])).rows[0].n;
  expect(n).toBe(0);
});
