
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 4,
});


const ID_SEMEADO = "claude-haiku-4-5";
const HAIKU_OF_REQUESTY = "anthropic/claude-haiku-4-5";

async function createOrganization(settings: Record<string, unknown> = {}): Promise<string> {
  const org = randomUUID();
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, $2, 'Roteador Automatico', 'Roteador Automatico')`,
    [org, `rot-auto-${org}`],
  );
  await pool.query(`update organizations set settings = $2::jsonb where id = $1`, [
    org,
    JSON.stringify(settings),
  ]);
  return org;
}

const IN_OPENROUTER = { llm: { provider: "openrouter" } };

const CURE_OF_APPENDIX = (() => {
  const sql = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
  const label = sql.indexOf('-- ---- classificador do roteador nasce "Automático" (migration 0530) ----');
  if (label < 0) throw new Error("bloco da 0530 ausente do apêndice do baseline.sql");
  const endOfBlock = sql.indexOf("\n-- ---- ", label + 10);
  const block = sql.slice(label, endOfBlock < 0 ? undefined : endOfBlock);
  const update = block.match(/update public\.ai_routers r[\s\S]*?;/);
  if (!update) throw new Error("UPDATE da cura ausente do bloco da 0530 no baseline.sql");
  return update[0].replace(/;$/, "");
})();

async function curar(...routers: string[]): Promise<void> {
  await pool.query(`${CURE_OF_APPENDIX}\n  and r.id = any($1::uuid[])`, [routers]);
}

async function createRouter(org: string, config: Record<string, unknown>): Promise<string> {
  const session = await createSession(org);
  const router = randomUUID();
  await pool.query(
    `insert into ai_routers (id, organization_id, name, channel_session_id, config)
     values ($1, $2, 'Roteador', $3, $4::jsonb)`,
    [router, org, session, JSON.stringify(config)],
  );
  return router;
}

async function configOf(router: string): Promise<Record<string, unknown>> {
  const { rows } = await pool.query<{ config: Record<string, unknown> }>(
    `select config from ai_routers where id = $1`,
    [router],
  );
  return rows[0]!.config;
}


async function createSession(org: string): Promise<string> {
  const session = randomUUID();
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1, $2, $3, 'WORKING', '\\x00'::bytea)`,
    [session, org, `rot-auto-${session}`],
  );
  return session;
}

beforeAll(async () => {
  await pool.query("select 1");
});

afterAll(async () => {
  await pool.end();
});

describe("ai_routers — classifier is born in 'Automatic'", () => {
  it("a router created without config does not gain classifier_model from the bank", async () => {
    const org = await createOrganization();
    const session = await createSession(org);
    const router = randomUUID();



    await pool.query(
      `insert into ai_routers (id, organization_id, name, channel_session_id)
       values ($1, $2, 'Roteador Hubiss', $3)`,
      [router, org, session],
    );

    const { rows } = await pool.query<{ config: Record<string, unknown> }>(
      `select config from ai_routers where id = $1`,
      [router],
    );

    expect(rows[0]!.config).not.toHaveProperty("classifier_model");

    expect(rows[0]!.config).toMatchObject({ sticky: true, min_confidence: 0.6 });
  });

  it("the column defaults to 0530, not the Anthropic id", async () => {

    const { rows } = await pool.query<{ dflt: string | null }>(
      `select pg_get_expr(adbin, adrelid) as dflt
       from pg_attrdef
       where adrelid = 'public.ai_routers'::regclass
         and adnum = (select attnum from pg_attribute
                      where attrelid = 'public.ai_routers'::regclass and attname = 'config')`,
    );
    expect(rows[0]!.dflt).not.toBeNull();
    expect(rows[0]!.dflt).not.toContain("classifier_model");
  });
});

describe("the cure reaches the seed that broke, and only it", () => {
  it("organization in OpenRouter: remove the seed and preserve the rest of the config", async () => {

    const router = await createRouter(await createOrganization(IN_OPENROUTER), {
      classifier_model: ID_SEMEADO,
      sticky: false,
      min_confidence: 0.85,
    });

    await curar(router);

    const config = await configOf(router);
    expect(config).not.toHaveProperty("classifier_model");

    expect(config).toMatchObject({ sticky: false, min_confidence: 0.85 });
  });

  it.each([
    ["sem settings.llm", {}],
    ["provider 'anthropic'", { llm: { provider: "anthropic" } }],
    ["provider vazio", { llm: { provider: "" } }],
    ["provider que não é texto", { llm: { provider: 5 } }],
  ])("Anthropic organization (%s): the seed worked and remains", async (caseValue, settings) => {
    const router = await createRouter(await createOrganization(settings), {
      classifier_model: ID_SEMEADO,
      sticky: true,
      min_confidence: 0.6,
    });

    await curar(router);

    expect(await configOf(router)).toMatchObject({ classifier_model: ID_SEMEADO });
  });

  it("Requesty's choice (anthropic/claude-haiku-4-5) is, even outside of Anthropic", async () => {


    const router = await createRouter(
      await createOrganization({ llm: { provider: "requesty" } }),
      { classifier_model: HAIKU_OF_REQUESTY, classifier_provider: "requesty" },
    );

    await curar(router);

    expect(await configOf(router)).toMatchObject({
      classifier_model: HAIKU_OF_REQUESTY,
      classifier_provider: "requesty",
    });
  });

  it("line with classifier_provider recorded is choice and remains", async () => {


    const router = await createRouter(await createOrganization(IN_OPENROUTER), {
      classifier_model: ID_SEMEADO,
      classifier_provider: "anthropic",
    });

    await curar(router);

    expect(await configOf(router)).toMatchObject({
      classifier_model: ID_SEMEADO,
      classifier_provider: "anthropic",
    });
  });

  it("the cure is idempotent", async () => {
    const router = await createRouter(await createOrganization(IN_OPENROUTER), {
      classifier_model: ID_SEMEADO,
      sticky: true,
    });

    await curar(router);
    const first = await configOf(router);
    await curar(router);

    expect(await configOf(router)).toEqual(first);
  });
});
