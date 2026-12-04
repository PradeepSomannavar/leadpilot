import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { CACHE_RATIO_METRIC, recordRunMetrics } from "@/lib/agent-engine/obs/metrics";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

const ORG = randomUUID();
const CONTACT = randomUUID();

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, $2, 'Métricas do run', 'Métricas do run')`,
    [ORG, `metricas-do-run-${ORG}`],
  );
});

afterAll(async () => {
  await pool.query("delete from metrics where organization_id = $1", [ORG]);
  await pool.query("delete from llm_calls where organization_id = $1", [ORG]);
  await pool.query("delete from job_queue where organization_id = $1", [ORG]);
  await pool.query("delete from organizations where id = $1", [ORG]);
  await pool.end();
});

async function metricsOfJob(jobId: string): Promise<Record<string, number>> {
  const { rows } = await pool.query<{ name: string; value: number }>(
    `select name, value::float8 as value from metrics
      where organization_id = $1 and labels->>'job_id' = $2`,
    [ORG, jobId],
  );
  return Object.fromEntries(rows.map((r) => [r.name, r.value]));
}

describe("recordRunMetrics in real bank", () => {
  it("⭐ run with AI and claim calls: records run metrics, waiting in queue and total time", async () => {
    const job = randomUUID();
    await pool.query(`insert into job_queue (id, organization_id, kind) values ($1, $2, 'watchdog')`, [job, ORG]);
    await pool.query(
      `insert into llm_calls (organization_id, job_id, purpose, provider, model,
                              input_tokens, output_tokens, cache_read_tokens, cost_cents, latency_ms)
       values ($1, $2, 'agent_turn', 'anthropic', 'claude-x', 1000, 100, 800, 2.5, 1200),
              ($1, $2, 'agent_turn', 'anthropic', 'claude-x', 500, 50, 0, 1.5, 800)`,
      [ORG, job],
    );
    const created = new Date(Date.now() - 5_000);
    const claim = new Date(Date.now() - 3_000);

    const calls = await recordRunMetrics(pool, {
      id: job,
      organization_id: ORG,
      contact_id: CONTACT,
      kind: "inbound_turn",
      created_at: created,
      claim_acquired_at: claim.toISOString(),
    });

    expect(calls).toBe(2);
    const m = await metricsOfJob(job);
    expect(m.run_llm_calls).toBe(2);
    expect(m.run_input_tokens).toBe(1500);
    expect(m.run_cost_cents).toBe(4);
    expect(m.run_llm_latency_ms).toBe(2000);

    expect(Object.keys(m).length).toBeGreaterThanOrEqual(8);
  });

  it("⭐ the cache ratio only counts the cacheable call: the 800 token classifier is left out", async () => {
    const job = randomUUID();
    await pool.query(`insert into job_queue (id, organization_id, kind) values ($1, $2, 'watchdog')`, [job, ORG]);
    await pool.query(
      `insert into llm_calls (organization_id, job_id, purpose, provider, model,
                              input_tokens, output_tokens, cache_read_tokens, cost_cents, latency_ms)
       values ($1, $2, 'agent_turn', 'anthropic', 'claude-x', 3700, 200, 1850, 3.0, 1000),
              ($1, $2, 'classifier', 'anthropic', 'claude-x', 800, 20, 700, 0.2, 200)`,
      [ORG, job],
    );

    const calls = await recordRunMetrics(pool, {
      id: job,
      organization_id: ORG,
      contact_id: CONTACT,
      kind: "inbound_turn",
      created_at: new Date(Date.now() - 5_000),
      claim_acquired_at: new Date(Date.now() - 3_000).toISOString(),
    });

    expect(calls).toBe(2);
    const m = await metricsOfJob(job);

    expect(m.run_input_tokens).toBe(4_500);

    expect(m[CACHE_RATIO_METRIC]).toBeCloseTo(0.5, 6);
  });

  it("run without AI call, just with claim: still records the wait and total time", async () => {
    const job = randomUUID();
    const calls = await recordRunMetrics(pool, {
      id: job,
      organization_id: ORG,
      contact_id: CONTACT,
      kind: "followup_turn",
      created_at: new Date(Date.now() - 2_000),
      claim_acquired_at: new Date(Date.now() - 1_000).toISOString(),
    });

    expect(calls).toBe(0);
    expect(Object.keys(await metricsOfJob(job)).length).toBe(2);
  });
});
