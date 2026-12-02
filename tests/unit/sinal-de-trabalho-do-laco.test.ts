import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { criarSinalDeTrabalho } from '@/lib/event-log/sinal-de-trabalho';

const SONECA_LONG_MS = 60_000;

let sign = criarSinalDeTrabalho();
let soneca: 'pendente' | 'prazo' | 'trabalho' | 'abortado' = 'pendente';


function sleep(ms: number, signal: AbortSignal): Promise<void> {
  soneca = 'pendente';
  return sign.dormir(ms, signal).then((reason) => {
    soneca = reason;
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  sign = criarSinalDeTrabalho();
  soneca = 'pendente';
});

afterEach(() => {
  vi.useRealTimers();
});

describe('sleep — the deadline, no wake', () => {
  it('solve it on time and NOT before', async () => {
    const abort = new AbortController();
    const wait = sleep(SONECA_LONG_MS, abort.signal);

    await vi.advanceTimersByTimeAsync(SONECA_LONG_MS - 1);
    expect(soneca).toBe('pendente');

    await vi.advanceTimersByTimeAsync(1);
    await wait;
    expect(soneca).toBe('prazo');
  });

  it('poorly calculated wait (NaN, Infinity, negative) drops to 0 — does not become a hot loop or infinite timer', async () => {
    for (const ms of [Number.NaN, Number.POSITIVE_INFINITY, -5]) {
      const abort = new AbortController();
      const wait = sleep(ms, abort.signal);
      await vi.advanceTimersByTimeAsync(0);
      await wait;
      expect(soneca, `ms=${ms}`).toBe('prazo');
    }
  });
});

describe('wake up — cut the nap in progress', () => {
  it('cuts 60s of snooze at the moment of waking up, not at the ceiling of recoil', async () => {
    const abort = new AbortController();
    const wait = sleep(SONECA_LONG_MS, abort.signal);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(soneca).toBe('pendente');

    sign.acordar();
    await vi.advanceTimersByTimeAsync(0);
    await wait;



    expect(soneca).toBe('trabalho');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('waking up with no one sleeping is CONSUMED by the next nap, and only once', async () => {
    sign.acordar();

    const abort1 = new AbortController();
    const first = sleep(SONECA_LONG_MS, abort1.signal);
    await vi.advanceTimersByTimeAsync(0);
    await first;
    expect(soneca).toBe('trabalho');
    expect(vi.getTimerCount()).toBe(0);


    sign.inicioDoTick();
    const abort2 = new AbortController();
    const second = sleep(SONECA_LONG_MS, abort2.signal);
    await vi.advanceTimersByTimeAsync(SONECA_LONG_MS - 1);
    expect(soneca).toBe('pendente');
    await vi.advanceTimersByTimeAsync(1);
    await second;
    expect(soneca).toBe('prazo');
  });

  it('two chords in a row are worth ONE cut nap — the signal does not accumulate', async () => {
    const abort = new AbortController();
    const wait = sleep(SONECA_LONG_MS, abort.signal);
    await vi.advanceTimersByTimeAsync(1_000);

    sign.acordar();
    sign.acordar();
    await vi.advanceTimersByTimeAsync(0);
    await wait;
    expect(soneca).toBe('trabalho');



    sign.inicioDoTick();
    const next = sleep(SONECA_LONG_MS, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(soneca, 'a segunda soneca foi cortada por um acordar já pago').toBe('pendente');
    await vi.advanceTimersByTimeAsync(SONECA_LONG_MS - 1_000);
    await next;
    expect(soneca).toBe('prazo');
  });

  it('ten chords during the same nap are still ONE', async () => {
    const abort = new AbortController();
    const wait = sleep(SONECA_LONG_MS, abort.signal);
    await vi.advanceTimersByTimeAsync(500);

    for (let i = 0; i < 10; i += 1) sign.acordar();
    await vi.advanceTimersByTimeAsync(0);
    await wait;
    expect(soneca).toBe('trabalho');

    sign.inicioDoTick();
    const nextLocal = new AbortController();
    const next = sleep(SONECA_LONG_MS, nextLocal.signal);
    await vi.advanceTimersByTimeAsync(1);
    expect(soneca).toBe('pendente');

    nextLocal.abort();
    await next;
    expect(soneca).toBe('abortado');
  });
});

describe('abort — shutdown cannot be swallowed', () => {
  it('aborting cuts the nap immediately and decides "aborted" (never rejects)', async () => {
    const abort = new AbortController();
    const wait = sleep(SONECA_LONG_MS, abort.signal);

    await vi.advanceTimersByTimeAsync(1_000);
    abort.abort();
    await wait;

    expect(soneca).toBe('abortado');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('signal already aborted does not schedule any timer', async () => {
    const abort = new AbortController();
    abort.abort();

    await sign.dormir(SONECA_LONG_MS, abort.signal);

    expect(vi.getTimerCount()).toBe(0);
  });

  it('waking DOES NOT leave abort listener hanging — a loop of days cannot leak', async () => {
    const abort = new AbortController();
    const remove = vi.spyOn(abort.signal, 'removeEventListener');
    const wait = sleep(SONECA_LONG_MS, abort.signal);
    await vi.advanceTimersByTimeAsync(1);

    sign.acordar();
    await vi.advanceTimersByTimeAsync(0);
    await wait;

    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
    expect(vi.getTimerCount()).toBe(0);
  });
});
