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
  _reiniciarProntidaoDoLaco,
  esperaOciosa,
  prontidaoDoLacoDeEventLog,
  proximaEspera,
  proximaRodadaOciosa,
  rodadasAteOTeto,
  runEventLogDrainLoop,
} = await import('@/lib/event-log/drain-loop');

const knobs = {
  intervalMs: 2_000,
  idleIntervalMs: 10_000,
  idleMaxMs: 60_000,
  staleSweepMs: 60_000,
  batchSize: 50,
};
const vazio: DrainSummary = { scanned: 0, done: 0, retried: 0, failed: 0, dead: 0 };
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const logger = log as unknown as Logger;

beforeEach(() => {
  vi.clearAllMocks();
  createAdminClient.mockReturnValue({ marcador: 'admin' });
  _reiniciarProntidaoDoLaco();
  _reiniciarSinalDeTrabalho();
});

describe('proximaEspera — a regra de ritmo', () => {
  it('tick que processou alguma linha mantém o laço rápido', () => {
    for (const campo of ['done', 'retried', 'failed', 'dead'] as const) {
      expect(proximaEspera({ ...vazio, scanned: 1, [campo]: 1 }, knobs)).toBe(knobs.intervalMs);
    }
  });

  it('tick ocioso recua para a espera longa', () => {
    expect(proximaEspera(vazio, knobs)).toBe(knobs.idleIntervalMs);
  });

  it('linha varrida mas NÃO processada conta como ocioso', () => {
    expect(proximaEspera({ ...vazio, scanned: 50 }, knobs)).toBe(knobs.idleIntervalMs);
  });

  it('dez rodadas ociosas recuam 10 → 20 → 40 → 60 e travam no teto', () => {
    // Antes: 10s PARA SEMPRE. A instalação parada batia no PostgREST 17,4×/min
    // (medido pelo @DPalmercs) e 2.084 de 2.084 respostas vinham vazias.
    const esperas = Array.from({ length: 10 }, (_, rodadas) => proximaEspera(vazio, knobs, rodadas));

    expect(esperas).toEqual([10_000, 20_000, 40_000, 60_000, 60_000, 60_000, 60_000, 60_000, 60_000, 60_000]);
    // O teto é o que impede o recuo de virar "acorda amanhã": sem ele, a décima
    // rodada ociosa esperaria 10s × 2⁹ ≈ 85 min.
    expect(Math.max(...esperas)).toBe(knobs.idleMaxMs);
  });

  it('tick que MEXEU em linha volta a 2s na rodada seguinte', () => {
    const feitos: DrainSummary = { ...vazio, done: 1 };

    expect(proximaRodadaOciosa(feitos, 6)).toBe(0);
    expect(proximaEspera(feitos, knobs, 6)).toBe(knobs.intervalMs);
    // E a rodada seguinte, se ociosa de novo, recomeça do piso (10s), não de 60s.
    expect(esperaOciosa(knobs, proximaRodadaOciosa(feitos, 6))).toBe(knobs.idleIntervalMs);
  });

  it('`scanned` sozinho NÃO tira o laço do ocioso — o contador continua subindo', () => {
    const varridas: DrainSummary = { ...vazio, scanned: 50 };

    expect(proximaRodadaOciosa(varridas, 1)).toBe(2);
    expect(proximaEspera(varridas, knobs, 1)).toBe(20_000);
  });

  it('contador absurdo não vira Infinity nem NaN', () => {
    for (const rodadas of [Number.MAX_SAFE_INTEGER, Number.POSITIVE_INFINITY, Number.NaN, -5]) {
      const espera = proximaEspera(vazio, knobs, rodadas);
      expect(Number.isFinite(espera), `rodadas=${rodadas} produziu espera não finita`).toBe(true);
      expect(espera).toBeGreaterThanOrEqual(knobs.idleIntervalMs);
      expect(espera).toBeLessThanOrEqual(knobs.idleMaxMs);
    }
    // E o arredondamento não deixa passar fração de rodada.
    expect(proximaEspera(vazio, knobs, 2.7)).toBe(40_000);
  });

  it('o teto do recuo nunca fica abaixo do piso, mesmo mal configurado', () => {
    // Teto menor que o piso não pode tornar o ocioso MAIS rápido que hoje —
    // configuração errada paga o ritmo antigo, não um laço girando mais.
    const torto = { ...knobs, idleMaxMs: 1_000 };
    expect(proximaEspera(vazio, torto, 0)).toBe(knobs.idleIntervalMs);
    expect(proximaEspera(vazio, torto, 5)).toBe(knobs.idleIntervalMs);
    expect(rodadasAteOTeto(torto)).toBe(0);
  });
});

describe('runEventLogDrainLoop', () => {
  it('drena com o batchSize dos knobs e para quando abortado', async () => {
    const abort = new AbortController();
    drainEventLog.mockImplementation(() => {
      abort.abort();
      return Promise.resolve({ ...vazio, done: 1 });
    });

    await runEventLogDrainLoop({ ...knobs, intervalMs: 0, idleIntervalMs: 0 }, logger, abort.signal);

    expect(ensureHandlersRegistered).toHaveBeenCalledOnce();
    // O primeiro tick SEMPRE varre `processing` preso: o worker que acabou de
    // subir não pode esperar um minuto para recolher o evento da queda anterior.
    expect(drainEventLog).toHaveBeenCalledWith({ marcador: 'admin' }, { limit: 50, varrerPresos: true });
  });

  it('varre `processing` preso no primeiro tick e no teto, não a cada tick (#3693)', async () => {
    const abort = new AbortController();
    const varreduras: Array<boolean | undefined> = [];
    drainEventLog.mockImplementation((_admin: unknown, opts: { varrerPresos?: boolean }) => {
      varreduras.push(opts.varrerPresos);
      if (varreduras.length >= 5) abort.abort();
      return Promise.resolve({ ...vazio, scanned: 3 });
    });

    const recuoRapido = {
      ...knobs,
      intervalMs: 0,
      idleIntervalMs: 5,
      idleMaxMs: 40,
      staleSweepMs: 3_600_000,
    };
    expect(rodadasAteOTeto(recuoRapido)).toBe(3);

    await runEventLogDrainLoop(recuoRapido, logger, abort.signal);

    expect(varreduras).toEqual([true, false, false, true, true]);
  });

  it('admin client indisponível DESLIGA o laço sem derrubar o worker', async () => {
    createAdminClient.mockImplementation(() => {
      throw new Error('env inválido — verifique no .env: INTERNAL_SECRET');
    });
    const abort = new AbortController();

    await expect(
      runEventLogDrainLoop(knobs, logger, abort.signal),
    ).resolves.toBeUndefined();

    expect(drainEventLog).not.toHaveBeenCalled();
    expect(log.error).toHaveBeenCalledOnce();
    expect(prontidaoDoLacoDeEventLog()).toEqual({
      carregado: false,
      motivo: expect.stringContaining('INTERNAL_SECRET'),
    });
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('erro num tick não interrompe o laço nem acelera as tentativas', async () => {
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

describe('wake — a mídia pendente corta a soneca (#3701)', () => {
  // Piso = teto = 60s: o recuo ocioso fica no teto desde a primeira rodada, que
  // é o pior caso de quem não tem atendimento (noite, fim de semana).
  const sonecaLonga = {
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

  it('o laço dormindo 60s acorda no meio da soneca: o tick seguinte chega na hora', async () => {
    const abort = new AbortController();
    const sinal = criarSinalDeTrabalho();
    let ticks = 0;
    drainEventLog.mockImplementation(() => {
      ticks += 1;
      return Promise.resolve({ ...vazio, scanned: 1 });
    });

    const laco = runEventLogDrainLoop(sonecaLonga, logger, abort.signal, { sinal });
    await vi.advanceTimersByTimeAsync(0);
    expect(ticks).toBe(1);
    // Metade da soneca (30 dos 60s): nenhum tick novo. É o comportamento certo
    // quando não há trabalho — e o que o wake tem de vencer.
    await vi.advanceTimersByTimeAsync(30_000);
    expect(ticks).toBe(1);

    // É o que `crm/drain.ts` faz ao adiar o turno por mídia pendente.
    sinal.acordar();
    await vi.advanceTimersByTimeAsync(0);
    expect(ticks, 'o wake não cortou a soneca: o laço esperou o teto do recuo').toBe(2);

    abort.abort();
    await laco;
  });

  it('o wake chega DENTRO do tick (a linha nasceu depois da consulta) e não se perde', async () => {
    const abort = new AbortController();
    const sinal = criarSinalDeTrabalho();
    let ticks = 0;
    drainEventLog.mockImplementation(() => {
      ticks += 1;
      if (ticks === 1) sinal.acordar();
      return Promise.resolve({ ...vazio, scanned: 1 });
    });

    const laco = runEventLogDrainLoop(sonecaLonga, logger, abort.signal, { sinal });
    await vi.advanceTimersByTimeAsync(0);
    expect(ticks, 'a soneca seguinte saiu antes do prazo, como devia').toBe(2);

    // E o pedido foi CONSUMIDO: a soneca seguinte dorme o prazo inteiro.
    await vi.advanceTimersByTimeAsync(59_000);
    expect(ticks).toBe(2);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(ticks).toBe(3);

    abort.abort();
    await laco;
  });

  it('dois acordes seguidos valem UM tick extra — o sinal não acumula', async () => {
    const abort = new AbortController();
    const sinal = criarSinalDeTrabalho();
    let ticks = 0;
    drainEventLog.mockImplementation(() => {
      ticks += 1;
      return Promise.resolve({ ...vazio, scanned: 1 });
    });

    const laco = runEventLogDrainLoop(sonecaLonga, logger, abort.signal, { sinal });
    await vi.advanceTimersByTimeAsync(0);
    expect(ticks).toBe(1);

    sinal.acordar();
    sinal.acordar();
    await vi.advanceTimersByTimeAsync(0);
    expect(ticks).toBe(2);

    // Nenhum terceiro tick de graça: o segundo acordar foi absorvido.
    await vi.advanceTimersByTimeAsync(30_000);
    expect(ticks).toBe(2);

    abort.abort();
    await laco;
  });

  it('acordarLacoDeEventLog() — o caminho de produção — corta a MESMA soneca', async () => {
    const abort = new AbortController();
    drainEventLog.mockResolvedValue({ ...vazio, scanned: 1 });

    const laco = runEventLogDrainLoop(sonecaLonga, logger, abort.signal);
    await vi.advanceTimersByTimeAsync(0);
    expect(drainEventLog).toHaveBeenCalledTimes(1);

    acordarLacoDeEventLog();
    await vi.advanceTimersByTimeAsync(0);
    expect(drainEventLog).toHaveBeenCalledTimes(2);

    abort.abort();
    await laco;
  });

  it('shutdown: abortar tira o laço da soneca de 60s na hora, com ou sem wake pendente', async () => {
    for (const comWake of [false, true]) {
      vi.clearAllMocks();
      const abort = new AbortController();
      const sinal = criarSinalDeTrabalho();
      drainEventLog.mockResolvedValue({ ...vazio, scanned: 1 });

      const laco = runEventLogDrainLoop(sonecaLonga, logger, abort.signal, { sinal });
      await vi.advanceTimersByTimeAsync(10_000);
      if (comWake) sinal.acordar();
      abort.abort();

      // Zero milissegundos de relógio falso: o desligamento não espera timer.
      await vi.advanceTimersByTimeAsync(0);
      await expect(laco, `comWake=${comWake}`).resolves.toBeUndefined();
      expect(vi.getTimerCount(), `comWake=${comWake}: timer pendurado`).toBe(0);
    }
  });
});
