import { describe, expect, it, vi } from "vitest";

import { intervaloDeEspera, rodarLoopDaFila } from "@/lib/agent-engine/queue/loop";
import { loadEnv } from "@/lib/agent-engine/env";
import type { SonecaDaFila } from "@/lib/agent-engine/queue/soneca";
import type { Logger } from "@/lib/agent-engine/obs/logger";

function logSpy(): Logger & { erros: { msg: string }[] } {
  const errors: { msg: string }[] = [];
  const noop = (): void => undefined;
  return {
    info: noop,
    warn: noop,
    error: (msg: string) => void errors.push({ msg }),
    erros: errors,
  } as unknown as Logger & { erros: { msg: string }[] };
}

const INTERVALOS = { ociosoMs: 2_000, retryMs: 250, ociosoMaxMs: 60_000 };

function sonecaOfLie(
  dormiu: number[] = [],
  sleep: SonecaDaFila["dormir"] = async (ms) => void dormiu.push(ms),
): SonecaDaFila {
  return { acordar: () => undefined, geracao: () => 0, dormir: sleep };
}

function stopAfterOf(n: number): { deveParar: () => boolean; contar: () => void } {
  let rodadas = 0;
  return { deveParar: () => rodadas >= n, contar: () => void rodadas++ };
}

describe("intervaloDeEspera", () => {
  it("first round with an empty queue sleeps the floor", () => {


    expect(intervaloDeEspera(null, INTERVALOS)).toBe(2_000);
    expect(intervaloDeEspera(null, INTERVALOS, 0)).toBe(2_000);
  });

  it("10 idle rounds in a row never exceed 60 s", () => {
    const esperas = Array.from({ length: 10 }, (_, rodadasOciosas) =>
      intervaloDeEspera(null, INTERVALOS, rodadasOciosas),
    );

    expect(esperas).toEqual([
      2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000, 60_000, 60_000, 60_000,
    ]);
    expect(Math.max(...esperas)).toBeLessThanOrEqual(60_000);
  });

  it("doc 242 (C): without QUEUE_IDLE_MAX_INTERVAL_MS indentation is OFF", () => {
    const base: NodeJS.ProcessEnv = {
      NODE_ENV: "test",
      SUPABASE_DB_URL: "postgresql://u:p@localhost:5432/db",
      NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "service-key",
    };
    const rodadas = (envCurrent: ReturnType<typeof loadEnv>) =>
      Array.from({ length: 10 }, (_, n) =>
        intervaloDeEspera(
          null,
          {
            ociosoMs: envCurrent.QUEUE_POLL_INTERVAL_MS,
            retryMs: envCurrent.QUEUE_CLAIM_RETRY_INTERVAL_MS,
            ociosoMaxMs: envCurrent.QUEUE_IDLE_MAX_INTERVAL_MS,
          },
          n,
        ),
      );


    for (const envCurrent of [loadEnv(base), loadEnv({ ...base, QUEUE_IDLE_MAX_INTERVAL_MS: "" })]) {
      expect(envCurrent.QUEUE_IDLE_MAX_INTERVAL_MS).toBeUndefined();
      expect(new Set(rodadas(envCurrent))).toEqual(new Set([2_000]));
    }

    expect(rodadas(loadEnv({ ...base, QUEUE_IDLE_MAX_INTERVAL_MS: "60000" })).at(-1)).toBe(60_000);
  });

  it("absurd counter does not become Infinity or NaN", () => {


    expect(intervaloDeEspera(null, INTERVALOS, 1_000)).toBe(60_000);
    expect(intervaloDeEspera(null, INTERVALOS, -5)).toBe(2_000);
  });

  it("the recoil does not leak into the other two branches", () => {
    expect(intervaloDeEspera(0, INTERVALOS, 7)).toBe(250);
    expect(intervaloDeEspera(-1, INTERVALOS, 7)).toBe(250);
    expect(intervaloDeEspera(500, INTERVALOS, 7)).toBe(500);
    expect(intervaloDeEspera(9_000, INTERVALOS, 7)).toBe(2_000);
  });

  it("already expired job that the claim did not catch keeps the pace short", () => {


    expect(intervaloDeEspera(0, INTERVALOS)).toBe(250);
    expect(intervaloDeEspera(-1, INTERVALOS)).toBe(250);
  });

  it("job scheduled ahead wakes up ON DUE, not ceiling", () => {


    expect(intervaloDeEspera(500, INTERVALOS)).toBe(500);
  });

  it("the ceiling limits the nap of a distant job", () => {

    expect(intervaloDeEspera(9_000, INTERVALOS)).toBe(2_000);
  });
});

describe("rodarLoopDaFila", () => {
  it("installation stopped DOES NOT open claim transaction", async () => {
    const claimar = vi.fn(async () => []);
    const clock = vi.fn(async () => null);
    const dormiu: number[] = [];
    const { deveParar: shouldStop, contar: count } = stopAfterOf(4);

    await rodarLoopDaFila({
      relogio: clock,
      claimar,
      aoClaimar: count,
      soneca: sonecaOfLie(dormiu),
      deveParar: shouldStop,
      intervalos: INTERVALOS,
      log: logSpy(),
    });

    expect(claimar).toHaveBeenCalledTimes(1);
    expect(clock).toHaveBeenCalledTimes(3);
    expect(dormiu).toEqual([250, 2_000, 4_000, 8_000]);
  });

  it("empty queue retreats and returns to minimum on first job", async () => {
    const relogios: (number | null)[] = [null, null, null, 0, null];
    const claims: { id: string }[][] = [[], [{ id: "job-1" }], []];
    const clock = vi.fn(async () => relogios.shift() ?? null);
    const claimar = vi.fn(async () => claims.shift() ?? []);
    const dormiu: number[] = [];
    const { deveParar: shouldStop, contar: count } = stopAfterOf(7);

    await rodarLoopDaFila({
      relogio: clock,
      claimar,
      aoClaimar: count,
      soneca: sonecaOfLie(dormiu),
      deveParar: shouldStop,
      intervalos: INTERVALOS,
      log: logSpy(),
    });

    expect(dormiu).toEqual([250, 2_000, 4_000, 8_000, 250, 2_000]);

    expect(claimar).toHaveBeenCalledTimes(3);
  });

  it("watch that LAUNCHES makes the loop claim anyway, and logs", async () => {
    const claimar = vi.fn(async () => []);
    const log = logSpy();
    const { deveParar: shouldStop, contar: count } = stopAfterOf(2);

    await rodarLoopDaFila({
      relogio: async () => {
        throw new Error("banco fora do ar");
      },
      claimar,
      aoClaimar: count,
      soneca: sonecaOfLie(),
      deveParar: shouldStop,
      intervalos: INTERVALOS,
      log,
    });



    expect(claimar).toHaveBeenCalledTimes(2);
    expect(log.erros.map((e) => e.msg)).toContain("queue clock unavailable — claim continues at the short pace");
  });

  it("aborted wait for shutdown TERMINATES loop instead of rejecting", async () => {
    const abortError = Object.assign(new Error("The operation was aborted"), { name: "AbortError" });

    await expect(
      rodarLoopDaFila({
        relogio: async () => null,
        claimar: async () => [],
        aoClaimar: () => undefined,
        soneca: sonecaOfLie([], async () => {
          throw abortError;
        }),
        deveParar: () => false,
        intervalos: INTERVALOS,
        log: logSpy(),
      }),
    ).resolves.toBeUndefined();
  });

  it("busy path does not pay the watch statement", async () => {
    const clock = vi.fn(async () => null);
    let round = 0;
    const claimar = vi.fn(async () => (round++ === 0 ? [{ id: "job-1" }, { id: "job-2" }] : []));
    const despachados: { id: string }[] = [];
    const { deveParar: shouldStop, contar: count } = stopAfterOf(2);

    await rodarLoopDaFila({
      relogio: clock,
      claimar,
      aoClaimar: (jobs) => {
        despachados.push(...jobs);
        count();
      },
      soneca: sonecaOfLie(),
      deveParar: shouldStop,
      intervalos: INTERVALOS,
      log: logSpy(),
    });



    expect(clock).toHaveBeenCalledTimes(0);
    expect(claimar).toHaveBeenCalledTimes(2);
    expect(despachados.map((j) => j.id)).toEqual(["job-1", "job-2"]);
  });

  it("After an empty round, the loop checks the clock again", async () => {


    const clock = vi.fn(async () => null);
    const { deveParar: shouldStop, contar: count } = stopAfterOf(3);

    await rodarLoopDaFila({
      relogio: clock,
      claimar: async () => [],
      aoClaimar: count,
      soneca: sonecaOfLie(),
      deveParar: shouldStop,
      intervalos: INTERVALOS,
      log: logSpy(),
    });



    expect(clock).toHaveBeenCalledTimes(2);
  });
});
