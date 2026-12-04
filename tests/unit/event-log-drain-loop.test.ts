import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Logger } from '@/lib/agent-engine/obs/logger';
import type { DrainSummary } from '@/lib/event-log/drain';
import {
  _reiniciarSinalDeTrabalho,
  acordarLacoDeEventLog,
  criarSinalDeTrabalho,
} from '@/lib/event-log/sinal-de-trabalho';

const drainEventLog = vi.fn();
const ensureHandlersRegistered = vi.fn();
const createAdminClient = vi.fn(() => ({ marcador: 'admin' }));

vi.mock('@/lib/event-log/drain', () => ({ drainEventLog }));
vi.mock('@/lib/event-log/register-handlers', () => ({ ensureHandlersRegistered }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient }));

const {
  _reiniciarProntidaoDoLaco: restart_Prontidao_Do_loop,
  esperaOciosa: waitOciosa,
  prontidaoDoLacoDeEventLog: prontidaoLoopOfEventLog,
  proximaEspera: nextWait,
  proximaRodadaOciosa: nextRoundOciosa,
  rodadasAteOTeto: rodadasUntilCeiling,
  runEventLogDrainLoop,
} = await import('@/lib/event-log/drain-loop');

const knobs = {
  intervalMs: 2_000,
  idleIntervalMs: 10_000,
  idleMaxMs: 60_000,
  staleSweepMs: 60_000,
  batchSize: 50,
};
const empty: DrainSummary = { scanned: 0, done: 0, retried: 0, failed: 0, dead: 0 };
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const logger = log as unknown as Logger;

beforeEach(() => {
  vi.clearAllMocks();
  createAdminClient.mockReturnValue({ marcador: 'admin' });
  restart_Prontidao_Do_loop();
  _reiniciarSinalDeTrabalho();
});

describe('nextWait — the rhythm rule', () => {
  it('tick that processed some line keeps the loop fast', () => {
    for (const field of ['done', 'retried', 'failed', 'dead'] as const) {
      expect(nextWait({ ...empty, scanned: 1, [field]: 1 }, knobs)).toBe(knobs.intervalMs);
    }
  });

  it('idle tick retreats to long wait', () => {
    expect(nextWait(empty, knobs)).toBe(knobs.idleIntervalMs);
  });

  it('line scanned but NOT processed counts as idle', () => {
    expect(nextWait({ ...empty, scanned: 50 }, knobs)).toBe(knobs.idleIntervalMs);
  });

  it('ten idle rounds recoil 10 → 20 → 40 → 60 and lock onto the ceiling', () => {


    const esperas = Array.from({ length: 10 }, (_, rodadas) => nextWait(empty, knobs, rodadas));

    expect(esperas).toEqual([10_000, 20_000, 40_000, 60_000, 60_000, 60_000, 60_000, 60_000, 60_000, 60_000]);


    expect(Math.max(...esperas)).toBe(knobs.idleMaxMs);
  });

  it('tick that MOVED in line returns to 2s in the next round', () => {
    const feitos: DrainSummary = { ...empty, done: 1 };

    expect(nextRoundOciosa(feitos, 6)).toBe(0);
    expect(nextWait(feitos, knobs, 6)).toBe(knobs.intervalMs);

    expect(waitOciosa(knobs, nextRoundOciosa(feitos, 6))).toBe(knobs.idleIntervalMs);
  });

  it('`scanned` alone DOES NOT take the loop out of idle — the counter continues to rise', () => {
    const varridas: DrainSummary = { ...empty, scanned: 50 };

    expect(nextRoundOciosa(varridas, 1)).toBe(2);
    expect(nextWait(varridas, knobs, 1)).toBe(20_000);
  });

  it('absurd counter does not become Infinity or NaN', () => {
    for (const rodadas of [Number.MAX_SAFE_INTEGER, Number.POSITIVE_INFINITY, Number.NaN, -5]) {
      const wait = nextWait(empty, knobs, rodadas);
      expect(Number.isFinite(wait), `rodadas=${rodadas} produziu espera não finita`).toBe(true);
      expect(wait).toBeGreaterThanOrEqual(knobs.idleIntervalMs);
      expect(wait).toBeLessThanOrEqual(knobs.idleMaxMs);
    }

    expect(nextWait(empty, knobs, 2.7)).toBe(40_000);
  });

  it('the ceiling of the setback never goes below the floor, even poorly configured', () => {


    const torto = { ...knobs, idleMaxMs: 1_000 };
    expect(nextWait(empty, torto, 0)).toBe(knobs.idleIntervalMs);
    expect(nextWait(empty, torto, 5)).toBe(knobs.idleIntervalMs);
    expect(rodadasUntilCeiling(torto)).toBe(0);
  });
});

describe('runEventLogDrainLoop', () => {
  it('drains with the batchSize of the knobs and stops when aborted', async () => {
    const abort = new AbortController();
    drainEventLog.mockImplementation(() => {
      abort.abort();
      return Promise.resolve({ ...empty, done: 1 });
    });

    await runEventLogDrainLoop({ ...knobs, intervalMs: 0, idleIntervalMs: 0 }, logger, abort.signal);

    expect(ensureHandlersRegistered).toHaveBeenCalledOnce();


    expect(drainEventLog).toHaveBeenCalledWith({ marcador: 'admin' }, { limit: 50, varrerPresos: true });
  });

  it('sweeps `processing` stuck on first tick and ceiling, not every tick (#3693)', async () => {
    const abort = new AbortController();
    const varreduras: Array<boolean | undefined> = [];
    drainEventLog.mockImplementation((admin: unknown, opts: { varrerPresos?: boolean }) => {
      varreduras.push(opts.varrerPresos);
      if (varreduras.length >= 5) abort.abort();
      return Promise.resolve({ ...empty, scanned: 3 });
    });

    const indentQuickly = {
      ...knobs,
      intervalMs: 0,
      idleIntervalMs: 5,
      idleMaxMs: 40,
      staleSweepMs: 3_600_000,
    };
    expect(rodadasUntilCeiling(indentQuickly)).toBe(3);

    await runEventLogDrainLoop(indentQuickly, logger, abort.signal);

    expect(varreduras).toEqual([true, false, false, true, true]);
  });

  it('admin client unavailable TURN OFF the loop without taking down the worker', async () => {
    createAdminClient.mockImplementation(() => {
      throw new Error('env inválido — verifique no .env: INTERNAL_SECRET');
    });
    const abort = new AbortController();

    await expect(
      runEventLogDrainLoop(knobs, logger, abort.signal),
    ).resolves.toBeUndefined();

    expect(drainEventLog).not.toHaveBeenCalled();
    expect(log.error).toHaveBeenCalledOnce();
    expect(prontidaoLoopOfEventLog()).toEqual({
      carregado: false,
      motivo: expect.stringContaining('INTERNAL_SECRET'),
    });
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('error in a tick does not interrupt the loop or speed up attempts', async () => {
    const abort = new AbortController();
    let ticks = 0;
    drainEventLog.mockImplementation(() => {
      ticks += 1;
      if (ticks >= 3) abort.abort();
      return Promise.reject(new Error('banco fora do ar'));
    });

    await runEventLogDrainLoop({ ...knobs, intervalMs: 0, idleIntervalMs: 0 }, logger, abort.signal);

    expect(ticks).toBe(3);
    expect(log.error).toHaveBeenCalledTimes(3);
  });
});

describe('wake — pending media cuts snooze (#3701)', () => {


  const sonecaLong = {
    ...knobs,
    intervalMs: 0,
    idleIntervalMs: 60_000,
    idleMaxMs: 60_000,
    staleSweepMs: 3_600_000,
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('the loop sleeping 60s wakes up in the middle of the nap: the next tick arrives on time', async () => {
    const abort = new AbortController();
    const sign = criarSinalDeTrabalho();
    let ticks = 0;
    drainEventLog.mockImplementation(() => {
      ticks += 1;
      return Promise.resolve({ ...empty, scanned: 1 });
    });

    const loop = runEventLogDrainLoop(sonecaLong, logger, abort.signal, { sinal: sign });
    await vi.advanceTimersByTimeAsync(0);
    expect(ticks).toBe(1);


    await vi.advanceTimersByTimeAsync(30_000);
    expect(ticks).toBe(1);


    sign.acordar();
    await vi.advanceTimersByTimeAsync(0);
    expect(ticks, 'o wake não cortou a soneca: o laço esperou o teto do recuo').toBe(2);

    abort.abort();
    await loop;
  });

  it('the wake arrives WITHIN the tick (the line was born after the query) and is not lost', async () => {
    const abort = new AbortController();
    const sign = criarSinalDeTrabalho();
    let ticks = 0;
    drainEventLog.mockImplementation(() => {
      ticks += 1;
      if (ticks === 1) sign.acordar();
      return Promise.resolve({ ...empty, scanned: 1 });
    });

    const loop = runEventLogDrainLoop(sonecaLong, logger, abort.signal, { sinal: sign });
    await vi.advanceTimersByTimeAsync(0);
    expect(ticks, 'a soneca seguinte saiu antes do prazo, como devia').toBe(2);


    await vi.advanceTimersByTimeAsync(59_000);
    expect(ticks).toBe(2);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(ticks).toBe(3);

    abort.abort();
    await loop;
  });

  it('two chords in a row are worth ONE extra tick — the signal does not accumulate', async () => {
    const abort = new AbortController();
    const sign = criarSinalDeTrabalho();
    let ticks = 0;
    drainEventLog.mockImplementation(() => {
      ticks += 1;
      return Promise.resolve({ ...empty, scanned: 1 });
    });

    const loop = runEventLogDrainLoop(sonecaLong, logger, abort.signal, { sinal: sign });
    await vi.advanceTimersByTimeAsync(0);
    expect(ticks).toBe(1);

    sign.acordar();
    sign.acordar();
    await vi.advanceTimersByTimeAsync(0);
    expect(ticks).toBe(2);


    await vi.advanceTimersByTimeAsync(30_000);
    expect(ticks).toBe(2);

    abort.abort();
    await loop;
  });

  it('wakeLacoDeEventLog() — the production path — cuts the SAME snooze', async () => {
    const abort = new AbortController();
    drainEventLog.mockResolvedValue({ ...empty, scanned: 1 });

    const loop = runEventLogDrainLoop(sonecaLong, logger, abort.signal);
    await vi.advanceTimersByTimeAsync(0);
    expect(drainEventLog).toHaveBeenCalledTimes(1);

    acordarLacoDeEventLog();
    await vi.advanceTimersByTimeAsync(0);
    expect(drainEventLog).toHaveBeenCalledTimes(2);

    abort.abort();
    await loop;
  });

  it('shutdown: abort removes the 60s snooze loop immediately, with or without pending wake', async () => {
    for (const withWake of [false, true]) {
      vi.clearAllMocks();
      const abort = new AbortController();
      const sign = criarSinalDeTrabalho();
      drainEventLog.mockResolvedValue({ ...empty, scanned: 1 });

      const loop = runEventLogDrainLoop(sonecaLong, logger, abort.signal, { sinal: sign });
      await vi.advanceTimersByTimeAsync(10_000);
      if (withWake) sign.acordar();
      abort.abort();


      await vi.advanceTimersByTimeAsync(0);
      await expect(loop, `comWake=${withWake}`).resolves.toBeUndefined();
      expect(vi.getTimerCount(), `comWake=${withWake}: timer pendurado`).toBe(0);
    }
  });
});
