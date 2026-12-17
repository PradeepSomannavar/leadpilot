import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { notifyMissingCapabilities } from "@/lib/agent-engine/agent/inbound-turn";
import { buildEphemeralPrefix } from "@/lib/ai/runtime/mcp_token";

import { GOV_ORG, GOV_ADMIN, seedGov, sql } from "./gov-helpers";

const PORT = process.env.TEST_DB_PORT ?? "54329";
const pool = new pg.Pool({
  connectionString: `postgres://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

beforeAll(async () => {
  seedGov();
  const { rows } = await pool.query<{ n: string }>(
    `select count(*)::text as n from public.organizations where id = $1`,
    [GOV_ORG],
  );


  if (rows[0]?.n !== "1") throw new Error(`pool fora do banco do harness (porta ${PORT})`);
});

afterAll(async () => {
  await pool.end();
});

async function mintar(runId: string): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into api_tokens (organization_id, created_by, name, prefix, token_hash, scopes, expires_at)
     values ($1, $2, $3, $4, decode(md5(random()::text), 'hex'), '[]'::jsonb, now() + interval '5 minutes')
     returning id`,
    [GOV_ORG, GOV_ADMIN, `agent-run:${runId}`, buildEphemeralPrefix(runId)],
  );
  return rows[0]!.id;
}

describe("ephemeral turn token", () => {
  it("the constraint that caused the defect actually exists", () => {


    const def = sql(
      `select pg_get_constraintdef(oid) from pg_constraint
        where conname = 'api_tokens_organization_id_prefix_key';`,
    );
    expect(def).toContain("organization_id");
    expect(def).toContain("prefix");
  });

  it("the SAME run lying twice does not collide — this is the case with retry", async () => {
    const runId = "7f3a91cc-0000-4000-8000-000000000001";
    const first = await mintar(runId);

    const second = await mintar(runId);
    expect(first).not.toBe(second);
  });

  it("ten mintages of the same run continue to pass", async () => {


    const runId = "7f3a91cc-0000-4000-8000-000000000002";
    const ids = new Set<string>();
    for (let i = 0; i < 10; i++) ids.add(await mintar(runId));
    expect(ids.size).toBe(10);
  });

  it("two runs with the same first 8 characters do not collide", async () => {


    const a = await mintar("aaaaaaaa-1111-4000-8000-000000000001");
    const b = await mintar("aaaaaaaa-2222-4000-8000-000000000002");
    expect(a).not.toBe(b);
  });
});

describe("the missing capabilities warning", () => {
  it("'capabilities_missing' is accepted by the bank (migration 0102)", () => {
    const def = sql(
      `select pg_get_constraintdef(oid) from pg_constraint
        where conname = 'agent_inbox_items_kind_check';`,
    );
    expect(def).toContain("capabilities_missing");
  });

  it("the notice appears in the Central and is doubled per episode opened", async () => {


    const mudo = { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined } as never;
    const count = async (): Promise<number> => {
      const { rows } = await pool.query<{ n: string }>(
        `select count(*)::text as n from agent_inbox_items
          where organization_id = $1 and kind = 'capabilities_missing' and status = 'open'`,
        [GOV_ORG],
      );
      return Number(rows[0]!.n);
    };

    await pool.query(
      `delete from agent_inbox_items where organization_id = $1 and kind = 'capabilities_missing'`,
      [GOV_ORG],
    );
    const CONV = "cccccccc-4444-4000-8000-000000000001";

    await notifyMissingCapabilities(pool, GOV_ORG, CONV, "ephemeral_token_insert_failed", mudo);
    expect(await count()).toBe(1);



    await notifyMissingCapabilities(pool, GOV_ORG, CONV, "de novo", mudo);
    await notifyMissingCapabilities(pool, GOV_ORG, CONV, "e de novo", mudo);
    expect(await count()).toBe(1);



    await pool.query(
      `update agent_inbox_items set status = 'resolved'
        where organization_id = $1 and kind = 'capabilities_missing'`,
      [GOV_ORG],
    );
    await notifyMissingCapabilities(pool, GOV_ORG, CONV, "voltou", mudo);
    expect(await count()).toBe(1);
  });
});
