import { expect, it, vi } from 'vitest';
import type pg from 'pg';

import { decidirRajada } from './debounce';

const target = { organizationId: 'org1', contactId: 'contato1' };
const T0 = 1_700_000_000_000;

interface QueuedJob {
  id: string;
  status: 'pending' | 'running' | 'done';
  runAfter: number;
  held: boolean;
  claimedEm: number;
  terminaEm: number;
  mensagens: number;
}

interface Scenario {
  debounceMs: number;
  intervaloDePollMs: number;
  cadenciaMs: number;
  turnoMs: number;
  quantasMensagens: number;
}

interface Summary {
  turnos: number;
  mensagens: number;
  maiorEsperaMs: number;
  mediaEsperaMs: number;
  maiorLote: number;
}


async function simulate(c: Scenario): Promise<Summary> {
  const queue: QueuedJob[] = [];
  const arrivals: { jobId: string; em: number }[] = [];
  let now = T0;
  let nextId = 1;

  const pool = {
    query: vi.fn().mockImplementation((sql: string, params: unknown[]) => {
      if (!sql.includes('select id, payload from job_queue')) throw new Error(`consulta inesperada: ${sql}`);
      if (String(params[1]) !== target.contactId) throw new Error('consulta de carona no contato errado');
      const job = queue.find(
        (j) => j.status === 'pending' && j.runAfter > now && !j.held,
      );
      return { rows: job === undefined ? [] : [{ id: job.id }] };
    }),
  } as unknown as pg.Pool;


  const tick = (): void => {
    for (const j of queue) {
      if (j.status === 'running' && j.terminaEm <= now) j.status = 'done';
    }
    for (const j of queue) {
      if (j.status !== 'pending' || j.runAfter > now) continue;
      if (queue.some((o) => o.status === 'running')) continue;
      j.status = 'running';
      j.claimedEm = now;
      j.terminaEm = now + c.turnoMs;
    }
  };

  const messagesAt = new Set(
    Array.from({ length: c.quantasMensagens }, (_, i) => T0 + i * c.cadenciaMs),
  );
  const horizonEnd =
    T0 + c.quantasMensagens * c.cadenciaMs + c.turnoMs * (c.quantasMensagens + 1) + c.debounceMs * 2;
  const timings = new Set<number>();
  for (let t = T0; t <= horizonEnd; t += c.intervaloDePollMs) timings.add(t);
  for (const t of messagesAt) timings.add(t);

  for (const t of [...timings].sort((a, b) => a - b)) {
    now = t;
    tick();
    if (!messagesAt.has(t)) continue;
    const decision = await decidirRajada(pool, target, c.debounceMs, now);
    if (decision.tipo === 'coalescido') {
      const job = queue.find((j) => j.id === decision.jobId);
      if (job === undefined) throw new Error('carona em job que não existe');
      job.mensagens += 1;
      arrivals.push({ jobId: job.id, em: now });
    } else {
      const job: QueuedJob = {
        id: `job-${nextId++}`,
        status: 'pending',
        runAfter: decision.runAfter?.getTime() ?? now,
        held: false,
        claimedEm: 0,
        terminaEm: 0,
        mensagens: 1,
      };
      queue.push(job);
      arrivals.push({ jobId: job.id, em: now });
    }
  }


  while (queue.some((j) => j.status !== 'done')) {
    now += c.intervaloDePollMs;
    tick();
  }

  const waits = arrivals.map((m) => {
    const job = queue.find((j) => j.id === m.jobId);
    if (job === undefined) throw new Error('mensagem sem job');
    return job.claimedEm - m.em;
  });

  return {
    turnos: queue.length,
    mensagens: arrivals.length,
    maiorEsperaMs: Math.max(...waits),
    mediaEsperaMs: Math.round(waits.reduce((sum, e) => sum + e, 0) / waits.length),
    maiorLote: Math.max(...queue.map((j) => j.mensagens)),
  };
}


const base = { debounceMs: 2_000, intervaloDePollMs: 1_000, cadenciaMs: 1_000, quantasMensagens: 24 };

it("measures a burst with a short turn: the cap is the window plus the claim tick", async () => {
  const summary = await simulate({ ...base, turnoMs: 1_500 });


  expect(summary).toEqual({
    turnos: 12,
    mensagens: 24,
    maiorEsperaMs: 2_000,
    mediaEsperaMs: 1_500,
    maiorLote: 2,
  });
  expect(summary.maiorLote).toBe(base.debounceMs / base.cadenciaMs);
  expect(summary.maiorEsperaMs).toBeLessThanOrEqual(base.debounceMs + base.intervaloDePollMs);
});

it("measures a burst with a long turn: waiting shifts from the window to the lane queue", async () => {
  const summary = await simulate({ ...base, turnoMs: 12_000 });
  expect(summary).toEqual({
    turnos: 12,
    mensagens: 24,
    maiorEsperaMs: 112_000,
    mediaEsperaMs: 56_500,
    maiorLote: 2,
  });
  expect(summary.maiorEsperaMs).toBeGreaterThan(base.debounceMs * 10);
});

it("measures a tight burst: the window combines the whole batch into one turn", async () => {
  const summary = await simulate({
    debounceMs: 2_000,
    intervaloDePollMs: 1_000,
    cadenciaMs: 200,
    turnoMs: 3_000,
    quantasMensagens: 12,
  });
  expect(summary).toEqual({
    turnos: 2,
    mensagens: 12,
    maiorEsperaMs: 3_000,
    mediaEsperaMs: 1_400,
    maiorLote: 10,
  });
  expect(summary.maiorLote).toBeGreaterThan(summary.mensagens / 2);
});
