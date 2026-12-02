import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import {
  claimJobs,
  enqueueJob,
  failJob,
  faltaParaOProximoJob,
  rescheduleJob,
} from "@/lib/agent-engine/queue/queue";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

const ORG = "0be7a70a-2580-4000-8000-000000000466";
const CONTACT = "0be7a70a-2580-4000-8000-000000000467";
const ERROR_TRANSIENT = new Error("429 rate limit reached for tokens (TPM)");

async function waitInSeconds(jobId: string): Promise<number> {
  const { rows } = await pool.query<{ s: string }>(
    "select extract(epoch from (run_after - now()))::numeric(10,3) as s from job_queue where id = $1",
    [jobId],
  );
  return Number(rows[0]?.s);
}

async function state(jobId: string): Promise<{ status: string; attempts: number }> {
  const { rows } = await pool.query<{ status: string; attempts: number }>(
    "select status, attempts from job_queue where id = $1",
    [jobId],
  );
  return rows[0]!;
}

async function timePassou(jobId: string): Promise<void> {
  await pool.query("update job_queue set run_after = now() - interval '1 second' where id = $1", [
    jobId,
  ]);
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'org-backoff-do-retry', 'Org Backoff do Retry LTDA', 'Org Backoff do Retry')
     on conflict (id) do nothing`,
    [ORG],
  );
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number)
     values ($1, $2, 'Lead do Backoff', '+5511900000466')
     on conflict (id) do nothing`,
    [CONTACT, ORG],
  );
});

afterEach(async () => {
  await pool.query("delete from job_queue where organization_id = $1", [ORG]);
  await pool.query("delete from agent_inbox_items where organization_id = $1", [ORG]);
});

afterAll(async () => {
  await pool.query("delete from job_queue where organization_id = $1", [ORG]);
  await pool.query("delete from agent_inbox_items where organization_id = $1", [ORG]);
  await pool.query("delete from contacts where id = $1", [CONTACT]);
  await pool.query("delete from organizations where id = $1", [ORG]);
  await pool.end();
});

describe("failJob: backoff exponencial no retry", () => {
  it("each attempt waits twice as long as the previous one — 10 s, 20 s, 40 s, 80 s", async () => {
    const { job } = await enqueueJob(pool, ORG, { kind: "inbound_turn", leadId: CONTACT });
    const expected = [10, 20, 40, 80];

    for (const [i, seconds] of expected.entries()) {
      const pegos = await claimJobs(pool, { workerId: "backoff", maxConcurrency: 8 });
      expect(pegos.map((j) => j.id), `tentativa ${i + 1}: o claim tinha de pegar o job`).toContain(
        job.id,
      );

      const returned = await failJob(pool, job.id, "backoff", ERROR_TRANSIENT);
      expect(returned?.status, `tentativa ${i + 1}`).toBe("pending");
      expect((await state(job.id)).attempts, `tentativa ${i + 1}`).toBe(i + 1);

      const wait = await waitInSeconds(job.id);
      expect(wait, `tentativa ${i + 1} devia esperar ${seconds}s`).toBeGreaterThan(seconds - 0.5);
      expect(wait, `tentativa ${i + 1} devia esperar ${seconds}s`).toBeLessThanOrEqual(seconds);

      await timePassou(job.id);
    }
  });

  it("the returned job cannot be claimed immediately — 12 claims in a row do not burn attempts", async () => {
    const { job } = await enqueueJob(pool, ORG, { kind: "inbound_turn", leadId: CONTACT });

    let withJob = 0;
    for (let i = 0; i < 12; i++) {
      const pegos = await claimJobs(pool, { workerId: "queima", maxConcurrency: 8 });
      if (pegos.length === 0) continue;
      withJob += 1;
      await failJob(pool, job.id, "queima", ERROR_TRANSIENT);
    }

    expect(withJob, "12 rodadas de claim só podiam alcançar o job UMA vez").toBe(1);
    const end = await state(job.id);
    expect(end.status).toBe("pending");
    expect(end.attempts, "as outras 4 tentativas continuam disponíveis").toBe(1);

    const { rows: alerts } = await pool.query<{ n: string }>(
      "select count(*)::text as n from agent_inbox_items where organization_id = $1 and kind = 'job_dead'",
      [ORG],
    );
    expect(alerts[0]!.n, "nenhum job_dead podia ter sido aberto").toBe("0");
  });

  it("the queue clock sees the wait — the worker sleeps instead of spinning", async () => {
    const { job } = await enqueueJob(pool, ORG, { kind: "inbound_turn", leadId: CONTACT });
    await claimJobs(pool, { workerId: "relogio", maxConcurrency: 8 });
    await failJob(pool, job.id, "relogio", ERROR_TRANSIENT);

    const missing = await faltaParaOProximoJob(pool);
    expect(typeof missing).toBe("number");
    expect(missing, "o relógio tem de mandar o laço dormir ~10 s").toBeGreaterThan(8_000);
    expect(missing, "e 10 s, não 20 — a escala dobrada reprova aqui").toBeLessThanOrEqual(10_000);
  });

  it("120s ceiling bites, and only above the default max_attempts", async () => {
    const { job } = await enqueueJob(pool, ORG, {
      kind: "inbound_turn",
      leadId: CONTACT,
      maxAttempts: 8,
    });
    const expected = [10, 20, 40, 80, 120, 120, 120];

    for (const [i, seconds] of expected.entries()) {
      const pegos = await claimJobs(pool, { workerId: "teto", maxConcurrency: 8 });
      expect(pegos.map((j) => j.id), `tentativa ${i + 1}`).toContain(job.id);
      await failJob(pool, job.id, "teto", ERROR_TRANSIENT);
      const wait = await waitInSeconds(job.id);
      expect(wait, `tentativa ${i + 1} devia esperar ${seconds}s`).toBeGreaterThan(seconds - 0.5);
      expect(wait, `tentativa ${i + 1} devia esperar ${seconds}s`).toBeLessThanOrEqual(seconds);
      await timePassou(job.id);
    }


    await claimJobs(pool, { workerId: "teto", maxConcurrency: 8 });
    await failJob(pool, job.id, "teto", ERROR_TRANSIENT);
    expect((await state(job.id)).status).toBe("dead");
  });

  it("running out of attempts does not reschedule: it becomes dead with the run_after untouched and the warning open", async () => {
    const { job } = await enqueueJob(pool, ORG, { kind: "inbound_turn", leadId: CONTACT });
    await pool.query(
      "update job_queue set attempts = 4, run_after = now() - interval '7 minutes' where id = $1",
      [job.id],
    );
    const before = await waitInSeconds(job.id);

    const pegos = await claimJobs(pool, { workerId: "morte", maxConcurrency: 8 });
    expect(pegos.map((j) => j.id)).toContain(job.id);
    const morto = await failJob(pool, job.id, "morte", ERROR_TRANSIENT);

    expect(morto?.status).toBe("dead");
    expect(morto?.attempts).toBe(5);
    const after = await waitInSeconds(job.id);
    expect(after, "run_after de um job dead não pode ser reescrito").toBeGreaterThan(before - 1);
    expect(after, "e muito menos empurrado para o futuro").toBeLessThan(0);

    const { rows: alerts } = await pool.query<{ severity: string; body: string }>(
      "select severity, body from agent_inbox_items where organization_id = $1 and kind = 'job_dead'",
      [ORG],
    );
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.severity).toBe("critical");
    expect(alerts[0]!.body).toContain("429 rate limit");
  });

  it("SESSION wait does not inherit backoff — rescheduleJob continues with its own delay", async () => {
    const { job } = await enqueueJob(pool, ORG, { kind: "inbound_turn", leadId: CONTACT });
    await claimJobs(pool, { workerId: "sessao", maxConcurrency: 8 });
    const postponed = await rescheduleJob(pool, job.id, "sessao", {
      delayMs: 3_000,
      reason: "sessão do canal fora do ar",
    });

    expect(postponed?.status).toBe("pending");
    expect(postponed?.attempts, "espera de sessão não consome tentativa").toBe(0);
    const wait = await waitInSeconds(job.id);
    expect(wait).toBeGreaterThan(2.5);
    expect(wait).toBeLessThanOrEqual(3);
  });
});
