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
const CONTATO = "0be7a70a-2580-4000-8000-000000000467";
const ERRO_TRANSITORIO = new Error("429 rate limit reached for tokens (TPM)");

async function esperaEmSegundos(jobId: string): Promise<number> {
  const { rows } = await pool.query<{ s: string }>(
    "select extract(epoch from (run_after - now()))::numeric(10,3) as s from job_queue where id = $1",
    [jobId],
  );
  return Number(rows[0]?.s);
}

async function estado(jobId: string): Promise<{ status: string; attempts: number }> {
  const { rows } = await pool.query<{ status: string; attempts: number }>(
    "select status, attempts from job_queue where id = $1",
    [jobId],
  );
  return rows[0]!;
}

async function oTempoPassou(jobId: string): Promise<void> {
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
    [CONTATO, ORG],
  );
});

afterEach(async () => {
  await pool.query("delete from job_queue where organization_id = $1", [ORG]);
  await pool.query("delete from agent_inbox_items where organization_id = $1", [ORG]);
});

afterAll(async () => {
  await pool.query("delete from job_queue where organization_id = $1", [ORG]);
  await pool.query("delete from agent_inbox_items where organization_id = $1", [ORG]);
  await pool.query("delete from contacts where id = $1", [CONTATO]);
  await pool.query("delete from organizations where id = $1", [ORG]);
  await pool.end();
});

describe("failJob: backoff exponencial no retry", () => {
  it("cada tentativa espera o dobro da anterior — 10 s, 20 s, 40 s, 80 s", async () => {
    const { job } = await enqueueJob(pool, ORG, { kind: "inbound_turn", leadId: CONTATO });
    const esperado = [10, 20, 40, 80];

    for (const [i, segundos] of esperado.entries()) {
      const pegos = await claimJobs(pool, { workerId: "backoff", maxConcurrency: 8 });
      expect(pegos.map((j) => j.id), `tentativa ${i + 1}: o claim tinha de pegar o job`).toContain(
        job.id,
      );

      const devolvido = await failJob(pool, job.id, "backoff", ERRO_TRANSITORIO);
      expect(devolvido?.status, `tentativa ${i + 1}`).toBe("pending");
      expect((await estado(job.id)).attempts, `tentativa ${i + 1}`).toBe(i + 1);

      const espera = await esperaEmSegundos(job.id);
      expect(espera, `tentativa ${i + 1} devia esperar ${segundos}s`).toBeGreaterThan(segundos - 0.5);
      expect(espera, `tentativa ${i + 1} devia esperar ${segundos}s`).toBeLessThanOrEqual(segundos);

      await oTempoPassou(job.id);
    }
  });

  it("o job devolvido não é reclamável na hora — 12 claims seguidos não queimam as tentativas", async () => {
    const { job } = await enqueueJob(pool, ORG, { kind: "inbound_turn", leadId: CONTATO });

    let comJob = 0;
    for (let i = 0; i < 12; i++) {
      const pegos = await claimJobs(pool, { workerId: "queima", maxConcurrency: 8 });
      if (pegos.length === 0) continue;
      comJob += 1;
      await failJob(pool, job.id, "queima", ERRO_TRANSITORIO);
    }

    expect(comJob, "12 rodadas de claim só podiam alcançar o job UMA vez").toBe(1);
    const final = await estado(job.id);
    expect(final.status).toBe("pending");
    expect(final.attempts, "as outras 4 tentativas continuam disponíveis").toBe(1);

    const { rows: alertas } = await pool.query<{ n: string }>(
      "select count(*)::text as n from agent_inbox_items where organization_id = $1 and kind = 'job_dead'",
      [ORG],
    );
    expect(alertas[0]!.n, "nenhum job_dead podia ter sido aberto").toBe("0");
  });

  it("o relógio da fila enxerga a espera — o worker dorme em vez de girar", async () => {
    const { job } = await enqueueJob(pool, ORG, { kind: "inbound_turn", leadId: CONTATO });
    await claimJobs(pool, { workerId: "relogio", maxConcurrency: 8 });
    await failJob(pool, job.id, "relogio", ERRO_TRANSITORIO);

    const falta = await faltaParaOProximoJob(pool);
    expect(typeof falta).toBe("number");
    expect(falta, "o relógio tem de mandar o laço dormir ~10 s").toBeGreaterThan(8_000);
    expect(falta, "e 10 s, não 20 — a escala dobrada reprova aqui").toBeLessThanOrEqual(10_000);
  });

  it("o teto de 120 s morde, e só acima do max_attempts padrão", async () => {
    const { job } = await enqueueJob(pool, ORG, {
      kind: "inbound_turn",
      leadId: CONTATO,
      maxAttempts: 8,
    });
    const esperado = [10, 20, 40, 80, 120, 120, 120];

    for (const [i, segundos] of esperado.entries()) {
      const pegos = await claimJobs(pool, { workerId: "teto", maxConcurrency: 8 });
      expect(pegos.map((j) => j.id), `tentativa ${i + 1}`).toContain(job.id);
      await failJob(pool, job.id, "teto", ERRO_TRANSITORIO);
      const espera = await esperaEmSegundos(job.id);
      expect(espera, `tentativa ${i + 1} devia esperar ${segundos}s`).toBeGreaterThan(segundos - 0.5);
      expect(espera, `tentativa ${i + 1} devia esperar ${segundos}s`).toBeLessThanOrEqual(segundos);
      await oTempoPassou(job.id);
    }

    // A 8ª esgota: `dead`, e a espera deixa de existir.
    await claimJobs(pool, { workerId: "teto", maxConcurrency: 8 });
    await failJob(pool, job.id, "teto", ERRO_TRANSITORIO);
    expect((await estado(job.id)).status).toBe("dead");
  });

  it("esgotar as tentativas não reagenda: vira dead com o run_after intocado e o aviso aberto", async () => {
    const { job } = await enqueueJob(pool, ORG, { kind: "inbound_turn", leadId: CONTATO });
    await pool.query(
      "update job_queue set attempts = 4, run_after = now() - interval '7 minutes' where id = $1",
      [job.id],
    );
    const antes = await esperaEmSegundos(job.id);

    const pegos = await claimJobs(pool, { workerId: "morte", maxConcurrency: 8 });
    expect(pegos.map((j) => j.id)).toContain(job.id);
    const morto = await failJob(pool, job.id, "morte", ERRO_TRANSITORIO);

    expect(morto?.status).toBe("dead");
    expect(morto?.attempts).toBe(5);
    const depois = await esperaEmSegundos(job.id);
    expect(depois, "run_after de um job dead não pode ser reescrito").toBeGreaterThan(antes - 1);
    expect(depois, "e muito menos empurrado para o futuro").toBeLessThan(0);

    const { rows: alertas } = await pool.query<{ severity: string; body: string }>(
      "select severity, body from agent_inbox_items where organization_id = $1 and kind = 'job_dead'",
      [ORG],
    );
    expect(alertas).toHaveLength(1);
    expect(alertas[0]!.severity).toBe("critical");
    expect(alertas[0]!.body).toContain("429 rate limit");
  });

  it("a espera de SESSÃO não herda o backoff — rescheduleJob continua com o próprio atraso", async () => {
    const { job } = await enqueueJob(pool, ORG, { kind: "inbound_turn", leadId: CONTATO });
    await claimJobs(pool, { workerId: "sessao", maxConcurrency: 8 });
    const adiado = await rescheduleJob(pool, job.id, "sessao", {
      delayMs: 3_000,
      reason: "sessão do canal fora do ar",
    });

    expect(adiado?.status).toBe("pending");
    expect(adiado?.attempts, "espera de sessão não consome tentativa").toBe(0);
    const espera = await esperaEmSegundos(job.id);
    expect(espera).toBeGreaterThan(2.5);
    expect(espera).toBeLessThanOrEqual(3);
  });
});
