import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("in-memory counter", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-10T12:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not accumulate a key per expired window", async () => {
    const { checkRateLimit, __chavesEmMemoriaParaTeste: __inMemoryKeysForTesting } = await import("./rate-limit");
    const WINDOW = 60;



    for (let i = 0; i < 400; i++) {
      await checkRateLimit("bucket:sonda", 10, WINDOW);
      vi.advanceTimersByTime(WINDOW * 1000);
    }

    expect(__inMemoryKeysForTesting()).toBeLessThan(60);
  });

  it("does NOT delete a live window, which would bypass the cap", async () => {


    const { checkRateLimit, __chavesEmMemoriaParaTeste: __inMemoryKeysForTesting } = await import("./rate-limit");

    const verdict: boolean[] = [];
    for (let i = 0; i < 4; i++) {
      verdict.push((await checkRateLimit("bucket:vivo", 3, 300)).allowed);
    }

    expect(verdict).toEqual([true, true, true, false]);
    expect(__inMemoryKeysForTesting()).toBeGreaterThan(0);
  });

  it("the scan does not reset a LIVE bucket during a burst, when scanning triggers", async () => {
    const { checkRateLimit } = await import("./rate-limit");

    const blockedItems: boolean[] = [];
    for (let i = 0; i < 300; i++) {
      blockedItems.push(!(await checkRateLimit("bucket:rajada", 3, 300)).allowed);
    }

    expect(blockedItems.slice(0, 3)).toEqual([false, false, false]);
    expect(
      blockedItems.slice(3).every(Boolean),
      "alguma tentativa passou depois do teto: a varredura apagou o balde da janela viva",
    ).toBe(true);
  });

  it("keys from different buckets coexist in the SAME window", async () => {
    const { checkRateLimit, __chavesEmMemoriaParaTeste: __inMemoryKeysForTesting } = await import("./rate-limit");

    await checkRateLimit("auth:login:ip:aaa", 5, 300);
    await checkRateLimit("auth:login:ip:bbb", 5, 300);
    await checkRateLimit("webhook_in:token", 5, 60);

    expect(__inMemoryKeysForTesting()).toBe(3);
  });

  it("window rollover resets counting: the counter uses FIXED windows", async () => {
    const { checkRateLimit } = await import("./rate-limit");

    expect((await checkRateLimit("bucket:vira", 1, 60)).count).toBe(1);
    expect((await checkRateLimit("bucket:vira", 1, 60)).allowed).toBe(false);

    vi.advanceTimersByTime(60_000);
    const after = await checkRateLimit("bucket:vira", 1, 60);
    expect(after.count).toBe(1);
    expect(after.allowed).toBe(true);
  });
});
