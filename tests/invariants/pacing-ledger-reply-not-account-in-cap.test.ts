import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { decidePacing } from "@/lib/agent-engine/pacing/engine";
import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import { loadPacingState, recordSend, recordSends } from "@/lib/agent-engine/pacing/store";

if (!process.env.TEST_DB_CONTAINER) throw new Error("rode via pnpm test:db");
const pool = new pg.Pool({
  host: "127.0.0.1",
  port: Number(process.env.TEST_DB_PORT ?? 54329),
  user: "postgres",
  password: "postgres",
  database: "postgres",
  max: 2,
});

const org = randomUUID();
const session = randomUUID();

const NOW = new Date("2026-07-28T13:00:00Z");
const TZ = "America/Sao_Paulo";

beforeAll(async () => {
  await pool.query(
    `insert into organizations(id,slug,legal_name,display_name,timezone)
     values($1::uuid,$1::text,'Teste Ledger','Teste Ledger',$2)`,
    [org, TZ],
  );
  await pool.query(
    `insert into channel_sessions(id,organization_id,provider,waha_session_name,status,webhook_secret_encrypted)
     values($1,$2,'waha','ledger-test','WORKING','\\x00'::bytea)`,
    [session, org],
  );
});
afterAll(() => pool.end());

async function state() {
  return loadPacingState(pool, org, session, { now: NOW, timezone: TZ, numberActivatedAt: null });
}

describe("the count of the day in the real schema", () => {
  it("column `resposta` exists, is boolean, with default false", async () => {
    const { rows } = await pool.query(
      `select data_type, column_default, is_nullable
         from information_schema.columns
        where table_name = 'pacing_ledger' and column_name = 'resposta'`,
    );
    expect(rows).toEqual([{ data_type: "boolean", column_default: "false", is_nullable: "NO" }]);
  });

  it("only the shot goes up `sentToday`; the answer does not go up, but it applies to the spacing", async () => {
    const before = (min: number) => new Date(NOW.getTime() - min * 60_000);
    await recordSend(pool, org, session, before(50));
    await recordSend(pool, org, session, before(40), {});
    await recordSend(pool, org, session, before(10), { resposta: true });

    await recordSend(pool, org, session, new Date(NOW.getTime() - 26 * 3_600_000), { resposta: true });

    const e = await state();
    expect(e.sentToday).toBe(2);
    expect(e.lastSentAt && new Date(e.lastSentAt).getTime()).toBe(NOW.getTime() - 10 * 60_000);
  });

  it("the engine, powered by the real state: shot blocked with the roof hit, response comes out", async () => {

    for (let i = 0; i < 18; i += 1) {
      await recordSend(pool, org, session, new Date(NOW.getTime() - (200 + i) * 1000));
    }
    const e = await state();
    expect(e.sentToday).toBe(20);
    const base = { now: NOW, knobs: PACING_DEFAULTS, state: e, crmDailyLimit: null, rng: () => 0 };
    expect(decidePacing(base).allow).toBe(false);
    expect(decidePacing({ ...base, resposta: true }).allow).toBe(true);

    expect(decidePacing({ ...base, resposta: true, prospeccao: true }).allow).toBe(false);
  });
});

describe("o volume do broadcast no schema real (`recordSends`)", () => {
  const number = randomUUID();
  const TEN_MIN_BEHIND = new Date(NOW.getTime() - 10 * 60_000);
  const today = async () =>
    (await loadPacingState(pool, org, number, { now: NOW, timezone: TZ, numberActivatedAt: null })).sentToday;

  beforeAll(async () => {
    await pool.query(
      `insert into channel_sessions(id,organization_id,provider,waha_session_name,status,webhook_secret_encrypted)
       values($1,$2,'waha','ledger-lote','WORKING','\\x00'::bytea)`,
      [number, org],
    );
  });

  it("repeating the batch does not add up; a larger report only completes; another batch adds", async () => {
    await recordSends(pool, org, number, TEN_MIN_BEHIND, 3, "c1:b1");
    expect(await today()).toBe(3);
    await recordSends(pool, org, number, NOW, 3, "c1:b1");
    expect(await today()).toBe(3);
    await recordSends(pool, org, number, NOW, 5, "c1:b1");
    expect(await today()).toBe(5);
    await recordSends(pool, org, number, NOW, 2, "c1:b1");
    expect(await today()).toBe(5);
    await recordSends(pool, org, number, NOW, 2, "c2:b2");
    expect(await today()).toBe(7);
  });
});
