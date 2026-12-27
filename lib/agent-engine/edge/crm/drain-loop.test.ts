// @vitest-environment node






import { afterEach, expect, it, vi } from 'vitest';
import type pg from 'pg';

import { runDrainLoop } from './drain';

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const knobs = {
  batchSize: 2,
  intervalMs: 2000,
  idleIntervalMs: 2000,
  debounceMs: 0,
  reapTimeoutMs: 60_000,
};
afterEach(() => vi.useRealTimers());

it.each([0, 1, 2])(
  "a batch of %s events respects idle/active pacing or drains the backlog without pausing",
  async (n) => {
    vi.useFakeTimers();
    const controller = new AbortController();
    let claims = 0;
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('returning e.id')) {
        claims++;
        if (claims === 2) controller.abort();

        return { rows: Array.from({ length: n }, (_, i) => ({ id: `e${i}`, payload: {} })) };
      }
      return { rows: [] };
    });
    const loop = runDrainLoop({ query } as unknown as pg.Pool, knobs, log, controller.signal);


    await vi.advanceTimersByTimeAsync(n === 2 ? 0 : 1999);
    if (n < 2) {
      expect(claims).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
    }
    await loop;
    expect(claims).toBe(2);
    expect(vi.getTimerCount()).toBe(0);
  },
);

it("removes the listener on each tick and aborts the wait without leaving a timer", async () => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const add = vi.spyOn(controller.signal, 'addEventListener');
  const remove = vi.spyOn(controller.signal, 'removeEventListener');
  const pool = { query: vi.fn(async () => ({ rows: [] })) } as unknown as pg.Pool;
  const loop = runDrainLoop(pool, knobs, log, controller.signal);
  await vi.advanceTimersByTimeAsync(6000);
  controller.abort();
  await loop;
  expect(add.mock.calls.length).toBeGreaterThan(2);
  expect(remove).toHaveBeenCalledTimes(add.mock.calls.length);
  expect(vi.getTimerCount()).toBe(0);
});
