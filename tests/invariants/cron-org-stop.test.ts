import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { tickCron } from "@/lib/agent-engine/cron/scheduler";
import { createLogger } from "@/lib/agent-engine/obs/logger";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});
const log = createLogger();

const ORG_STOPPED = "c0de0496-8888-4000-8000-00000000000a";
const ORG_ACTIVE = "c0de0496-8888-4000-8000-00000000000b";
const CONTACT = "c0de0496-8888-4000-8000-0000000000c1";
const CRON_RECORRENTE = "c0de0496-8888-4000-8000-0000000000d1";
const CRON_UNIQUE = "c0de0496-8888-4000-8000-0000000000d2";
const HOUR = 3_600_000;
const WON_IN = "2000-01-01T00:00:00Z";

beforeAll(async () => {
  await pool.query(`
    insert into public.organizations (id, slug, legal_name, display_name, status, suspended_kind, suspended_at) values
      ('${ORG_STOPPED}', 'cron-0501-parada', 'Parada', 'Parada', 'suspended', 'administrativa', now()),
      ('${ORG_ACTIVE}', 'cron-0501-ativa', 'Ativa', 'Ativa', 'active', null, null)
      on conflict (id) do nothing;
    insert into public.contacts (id, organization_id, display_name)
      values ('${CONTACT}', '${ORG_STOPPED}', 'Contato cron 0501') on conflict (id) do nothing;
    insert into public.cron_jobs (id, organization_id, contact_id, kind, interval_ms, job_kind, next_run_at) values
      ('${CRON_RECORRENTE}', '${ORG_STOPPED}', '${CONTACT}', 'every', ${HOUR}, 'followup_turn', '${WON_IN}'),
      ('${CRON_UNIQUE}', '${ORG_STOPPED}', '${CONTACT}', 'at', null, 'followup_turn', '${WON_IN}')
      on conflict (id) do nothing;
  `);
});

afterAll(async () => {
  await pool.end();
});

describe("tickCron × stopped organization, in real Postgres", () => {
  it("control: pool role runs fn_org_operante and ruler responds", async () => {
    const { rows } = await pool.query<{ parada: boolean; ativa: boolean }>(
      "select public.fn_org_operante($1) as parada, public.fn_org_operante($2) as ativa",
      [ORG_STOPPED, ORG_ACTIVE],
    );
    expect(rows[0]).toEqual({ parada: false, ativa: true });
  });

  it("the losers of the stopped org advance/close without job, with last_error org_not_operating", async () => {
    await tickCron(pool, { batchSize: 2, staggerWindowMs: 0, retryBaseMs: 1000 }, log);

    const { rows: pending } = await pool.query(
      "select count(*)::int as n from public.cron_jobs where id in ($1, $2) and enabled and next_run_at <= now()",
      [CRON_RECORRENTE, CRON_UNIQUE],
    );
    expect(pending[0].n, "o tick não reivindicou os dois crons da org parada").toBe(0);
    const { rows: jobs } = await pool.query("select count(*)::int as n from public.job_queue where organization_id = $1", [ORG_STOPPED]);
    expect(jobs[0].n).toBe(0);
    const { rows: crons } = await pool.query<{ id: string; enabled: boolean; last_error: string; futuro: boolean }>(
      "select id, enabled, last_error, next_run_at > now() as futuro from public.cron_jobs where id in ($1, $2) order by id",
      [CRON_RECORRENTE, CRON_UNIQUE],
    );
    expect(crons).toEqual([
      { id: CRON_RECORRENTE, enabled: true, last_error: "org_nao_operante", futuro: true },
      { id: CRON_UNIQUE, enabled: false, last_error: "org_nao_operante", futuro: false },
    ]);
  });
});
