import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { claimJobs, faltaParaOProximoJob } from "@/lib/agent-engine/queue/queue";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

const ORG = "0be7a70a-2580-4000-8000-000000000001";
const CONTACT = "0be7a70a-2580-4000-8000-000000000002";

async function enfileirar(opts: {
  status?: string;
  runAfter?: string;
  contato?: string | null;
}): Promise<void> {
  const contact = opts.contato === undefined ? CONTACT : opts.contato;
  const kind = contact === null ? "watchdog" : "inbound_turn";
  await pool.query(
    `insert into job_queue (organization_id, contact_id, kind, payload, status, run_after)
     values ($1, $2, $3, '{}'::jsonb, $4, ${opts.runAfter ?? "now()"})`,
    [ORG, contact, kind, opts.status ?? "pending"],
  );
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'org-relogio-fila', 'Org Relogio LTDA', 'Org Relogio')
     on conflict (id) do nothing`,
    [ORG],
  );
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number)
     values ($1, $2, 'Lead do Relogio', '+5511900000258')
     on conflict (id) do nothing`,
    [CONTACT, ORG],
  );
});

afterEach(async () => {
  await pool.query("delete from job_queue where organization_id = $1", [ORG]);
});

afterAll(async () => {
  await pool.query("delete from job_queue where organization_id = $1", [ORG]);
  await pool.query("delete from contacts where id = $1", [CONTACT]);
  await pool.query("delete from organizations where id = $1", [ORG]);
  await pool.end();
});

describe("faltaParaOProximoJob", () => {
  it("empty queue returns null — not zero", async () => {


    await expect(faltaParaOProximoJob(pool)).resolves.toBeNull();
  });

  it("job scheduled ahead returns the remaining milliseconds, as number", async () => {


    await enfileirar({ runAfter: "now() + interval '8 seconds'" });
    const missing = await faltaParaOProximoJob(pool);
    expect(typeof missing).toBe("number");
    expect(missing).toBeGreaterThan(7_000);
    expect(missing).toBeLessThanOrEqual(8_000);
  });

  it("job already expired returns zero — the branch that authorizes the claim", async () => {
    await enfileirar({ runAfter: "now() - interval '5 seconds'" });
    await expect(faltaParaOProximoJob(pool)).resolves.toBe(0);
  });

  it("job that is not pending is invisible to the clock", async () => {


    for (const status of ["running", "done", "dead", "failed"]) {
      await pool.query("delete from job_queue where organization_id = $1", [ORG]);
      await enfileirar({ status, contato: null });
      await expect(faltaParaOProximoJob(pool)).resolves.toBeNull();
    }
  });

  it("run_after = 'infinity' does not overflow int4 — returns 24h clamp", async () => {
    await enfileirar({ runAfter: "'infinity'::timestamptz" });
    await expect(faltaParaOProximoJob(pool)).resolves.toBe(86_400_000);
  });

  it("job at 400 days is also clamped", async () => {
    await enfileirar({ runAfter: "now() + interval '400 days'" });
    await expect(faltaParaOProximoJob(pool)).resolves.toBe(86_400_000);
  });

  it("the closest job is the boss", async () => {
    await enfileirar({ runAfter: "now() + interval '1 hour'", contato: null });
    await enfileirar({ runAfter: "now() + interval '3 seconds'", contato: null });
    const missing = await faltaParaOProximoJob(pool);
    expect(missing).toBeGreaterThan(2_000);
    expect(missing).toBeLessThanOrEqual(3_000);
  });

  it("uses the partial index that already exists — does not do seq scan", async () => {
    await pool.query(
      `insert into job_queue (organization_id, contact_id, kind, payload, status, run_after)
       select $1, null, 'watchdog', '{}'::jsonb, 'done', now()
         from generate_series(1, 5000)`,
      [ORG],
    );
    await pool.query("analyze job_queue");
    const { rows } = await pool.query<{ "QUERY PLAN": string }>(
      `explain (analyze, buffers)
       select case
                when min(run_after) is null then null
                else least(
                       greatest(extract(epoch from (min(run_after) - now())) * 1000, 0),
                       86400000
                     )::int
              end as falta_ms
         from job_queue
        where status = 'pending'`,
    );
    const plan = rows.map((r) => r["QUERY PLAN"]).join("\n");
    expect(plan).toContain("idx_job_queue_claim");
    expect(plan).not.toContain("Seq Scan");
  });

  it("the clock never hides a job from the claim — the border states", async () => {
    const cases: { nome: string; preparar: () => Promise<void>; cap: number }[] = [
      {
        nome: "pending vencido, lane livre",
        preparar: async () => void (await enfileirar({ runAfter: "now() - interval '1 second'" })),
        cap: 8,
      },
      {
        nome: "lane ocupada pelo mesmo contato",
        preparar: async () => {
          await enfileirar({ status: "running" });
          await enfileirar({ runAfter: "now() - interval '1 second'" });
        },
        cap: 8,
      },
      {
        nome: "cap cheio",
        preparar: async () => {
          await enfileirar({ status: "running", contato: null });
          await enfileirar({ runAfter: "now() - interval '1 second'", contato: null });
        },
        cap: 1,
      },
    ];

    for (const caseValue of cases) {
      await pool.query("delete from job_queue where organization_id = $1", [ORG]);
      await caseValue.preparar();
      const missing = await faltaParaOProximoJob(pool);
      const pegos = await claimJobs(pool, { workerId: `relogio-${caseValue.nome}`, maxConcurrency: caseValue.cap });

      if (pegos.length > 0) {
        expect(missing, caseValue.nome).not.toBeNull();
        expect(missing, caseValue.nome).toBeLessThanOrEqual(0);
      }

      expect(missing, caseValue.nome).not.toBeNull();
    }
  });
});
