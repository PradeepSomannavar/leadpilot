import { beforeEach, describe, expect, it, vi } from "vitest";


const misconf = {
  get: vi.fn(async () => null),
  incr: vi.fn(async () => {
    throw new Error("MISCONF Redis is configured to save RDB snapshots, but ...");
  }),
  expire: vi.fn(async () => 1),
};


const dead = {
  get: vi.fn(async () => {
    throw new Error("fetch failed");
  }),
  incr: vi.fn(async () => {
    throw new Error("fetch failed");
  }),
  expire: vi.fn(async () => 1),
};

let current: typeof misconf | typeof dead = misconf;

vi.mock("@upstash/redis", () => ({
  Redis: class {
    get = (...a: unknown[]) => current.get(...(a as []));
    incr = (...a: unknown[]) => current.incr(...(a as []));
    expire = (...a: unknown[]) => current.expire(...(a as []));
  },
}));

vi.mock("@/lib/env", () => ({
  env: {
    UPSTASH_REDIS_REST_URL: "https://redis-de-teste.example",
    UPSTASH_REDIS_REST_TOKEN: "token-de-teste",
  },
}));

describe("peekRateLimit with Redis rejecting writes (MISCONF)", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("sees the counter incr had to retain in memory", async () => {
    current = misconf;
    const { checkRateLimit, peekRateLimit } = await import("./rate-limit");


    for (let i = 0; i < 3; i++) await checkRateLimit("auth:login:id:sonda", 5, 300);



    expect(misconf.incr, "o incr precisa ter sido tentado e recusado").toHaveBeenCalled();
    expect(misconf.get, "o get ainda não foi chamado neste ponto").not.toHaveBeenCalled();



    expect(await peekRateLimit("auth:login:id:sonda", 300)).toBe(3);
  });

  it("the account cap blocks again: sixth attempt, not the nth", async () => {
    current = misconf;
    const { checkRateLimit, peekRateLimit } = await import("./rate-limit");
    const CAP = 5;



    const blocks: boolean[] = [];
    for (let i = 0; i < 10; i++) {
      blocks.push((await peekRateLimit("auth:login:id:vitima", 300)) >= CAP);
      await checkRateLimit("auth:login:id:vitima", CAP, 300);
    }

    expect(blocks).toEqual([false, false, false, false, false, true, true, true, true, true]);
  });

  it("CONTROL: complete Redis downtime already honored the cap; the hole was PARTIAL state", async () => {
    current = dead;
    const { checkRateLimit, peekRateLimit } = await import("./rate-limit");
    const CAP = 5;

    const blocks: boolean[] = [];
    for (let i = 0; i < 10; i++) {
      blocks.push((await peekRateLimit("auth:login:id:controle", 300)) >= CAP);
      await checkRateLimit("auth:login:id:controle", CAP, 300);
    }

    expect(blocks).toEqual([false, false, false, false, false, true, true, true, true, true]);
  });
});
