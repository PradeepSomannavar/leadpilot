import { describe, expect, it, vi } from "vitest";

import {
  intervaloDoPollingDoEnv,
  proximoIntervaloOcioso,
  tetoDoRecuoDoEnv,
} from "@/lib/agent-engine/queue/recuo";

const BASE = 2_000;
const CAP = 60_000;

describe("proximoIntervaloOcioso — backoff calculation", () => {
  it("(a) 0, 1, 2 and 5 empty passes yield INCREASING intervals without exceeding the cap", () => {
    const intervals = [0, 1, 2, 5].map((passes) =>
      proximoIntervaloOcioso({ passadasVazias: passes, baseMs: BASE, tetoMs: CAP }),
    );



    expect(intervals).toEqual([2_000, 4_000, 8_000, 60_000]);

    for (let i = 1; i < intervals.length; i += 1) {
      expect(intervals[i]!).toBeGreaterThan(intervals[i - 1]!);
    }
    for (const ms of intervals) expect(ms).toBeLessThanOrEqual(CAP);
  });

  it("(a) the cap is the CAP: 10 and 1,000 empty passes stop there, never above", () => {
    expect(proximoIntervaloOcioso({ passadasVazias: 4, baseMs: BASE, tetoMs: CAP })).toBe(32_000);
    expect(proximoIntervaloOcioso({ passadasVazias: 5, baseMs: BASE, tetoMs: CAP })).toBe(CAP);
    expect(proximoIntervaloOcioso({ passadasVazias: 6, baseMs: BASE, tetoMs: CAP })).toBe(CAP);
    for (const passes of [10, 100, 1_000, 2 ** 30]) {
      expect(proximoIntervaloOcioso({ passadasVazias: passes, baseMs: BASE, tetoMs: CAP })).toBe(
        CAP,
      );
    }
  });

  it("(b) a pass with work resets backoff to the FLOOR immediately", () => {
    expect(proximoIntervaloOcioso({ passadasVazias: 0, baseMs: BASE, tetoMs: CAP })).toBe(BASE);
    expect(proximoIntervaloOcioso({ passadasVazias: 0, baseMs: 250, tetoMs: CAP })).toBe(250);
  });

  it("a cap below the floor does not shrink the floor; absent cap disables backoff", () => {

    for (const passes of [0, 3, 20]) {
      expect(proximoIntervaloOcioso({ passadasVazias: passes, baseMs: BASE })).toBe(BASE);
    }

    expect(proximoIntervaloOcioso({ passadasVazias: 9, baseMs: BASE, tetoMs: 500 })).toBe(BASE);
  });

  it("an absurd or negative counter does not become Infinity or NaN", () => {
    expect(
      Number.isFinite(
        proximoIntervaloOcioso({ passadasVazias: 2 ** 30, baseMs: BASE, tetoMs: CAP }),
      ),
    ).toBe(true);
    expect(proximoIntervaloOcioso({ passadasVazias: -5, baseMs: BASE, tetoMs: CAP })).toBe(BASE);
    expect(proximoIntervaloOcioso({ passadasVazias: Number.NaN, baseMs: BASE, tetoMs: CAP })).toBe(
      BASE,
    );
  });

  it("jitter, if used, cannot exceed the cap or fall below the floor", () => {

    const atCap = proximoIntervaloOcioso({
      passadasVazias: 20,
      baseMs: BASE,
      tetoMs: CAP,
      sortear: () => 1,
    });
    const atFloor = proximoIntervaloOcioso({
      passadasVazias: 20,
      baseMs: BASE,
      tetoMs: CAP,
      sortear: () => 0,
    });

    expect(atCap).toBe(CAP);
    expect(atFloor).toBeGreaterThanOrEqual(Math.floor(CAP * 0.8));
    expect(atFloor).toBeLessThanOrEqual(CAP);
    for (const draw of [0, 0.1, 0.5, 0.9, 0.999, 1]) {
      const ms = proximoIntervaloOcioso({
        passadasVazias: 20,
        baseMs: BASE,
        tetoMs: CAP,
        sortear: () => draw,
      });
      expect(ms).toBeLessThanOrEqual(CAP);
      expect(ms).toBeGreaterThanOrEqual(BASE);
    }
  });

  it("an invalid floor is a programming error, not a silent value", () => {
    for (const baseMs of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => proximoIntervaloOcioso({ passadasVazias: 0, baseMs, tetoMs: CAP })).toThrow(
        RangeError,
      );
    }
  });
});

describe("polling env: invalid values fall back with a warning, never crashing the worker", () => {
  const warnings: string[] = [];
  const notify = (msg: string): void => void warnings.push(msg);

  it("(c) an invalid cap becomes undefined (backoff OFF) and warns without throwing", () => {
    for (const raw of ["abc", "-5", "0", "1.5", "6e4", "60000ms"]) {
      warnings.length = 0;
      expect(() =>
        tetoDoRecuoDoEnv(raw, { nome: "QUEUE_IDLE_MAX_INTERVAL_MS", avisar: notify }),
      ).not.toThrow();
      expect(
        tetoDoRecuoDoEnv(raw, { nome: "QUEUE_IDLE_MAX_INTERVAL_MS", avisar: notify }),
      ).toBeUndefined();
      expect(warnings.join(" ")).toContain("QUEUE_IDLE_MAX_INTERVAL_MS");
    }
  });

  it("(c) an invalid floor uses the product default (2000 ms) and warns without throwing", () => {
    for (const raw of ["abc", "-5", "0", "2.5"]) {
      warnings.length = 0;
      expect(() =>
        intervaloDoPollingDoEnv(raw, { nome: "QUEUE_POLL_INTERVAL_MS", padraoMs: 2_000, avisar: notify }),
      ).not.toThrow();
      expect(
        intervaloDoPollingDoEnv(raw, { nome: "QUEUE_POLL_INTERVAL_MS", padraoMs: 2_000, avisar: notify }),
      ).toBe(2_000);
      expect(warnings.join(" ")).toContain("QUEUE_POLL_INTERVAL_MS");
    }
  });

  it("(d) a valid value is respected with or without surrounding spaces", () => {
    for (const raw of ["60000", " 60000 ", "60000\n"]) {
      warnings.length = 0;
      expect(tetoDoRecuoDoEnv(raw, { nome: "QUEUE_IDLE_MAX_INTERVAL_MS", avisar: notify })).toBe(60_000);
      expect(warnings).toEqual([]);
    }
    expect(
      intervaloDoPollingDoEnv("1500", { nome: "QUEUE_POLL_INTERVAL_MS", padraoMs: 2_000, avisar: notify }),
    ).toBe(1_500);
    expect(
      intervaloDoPollingDoEnv("1500", { nome: "QUEUE_POLL_INTERVAL_MS", padraoMs: 2_000, avisar: notify }),
    ).not.toBe(2_000);
  });

  it("empty and absent values do NOT warn: documented default, not an error", () => {
    warnings.length = 0;
    expect(
      tetoDoRecuoDoEnv(undefined, { nome: "QUEUE_IDLE_MAX_INTERVAL_MS", avisar: notify }),
    ).toBeUndefined();
    expect(tetoDoRecuoDoEnv("", { nome: "QUEUE_IDLE_MAX_INTERVAL_MS", avisar: notify })).toBeUndefined();

    expect(tetoDoRecuoDoEnv("   ", { nome: "QUEUE_IDLE_MAX_INTERVAL_MS", avisar: notify })).toBeUndefined();
    expect(
      intervaloDoPollingDoEnv(undefined, {
        nome: "QUEUE_POLL_INTERVAL_MS",
        padraoMs: 2_000,
        avisar: notify,
      }),
    ).toBe(2_000);
    expect(
      intervaloDoPollingDoEnv("", { nome: "QUEUE_POLL_INTERVAL_MS", padraoMs: 2_000, avisar: notify }),
    ).toBe(2_000);
    expect(warnings).toEqual([]);
  });

  it("the warning names the value and effective replacement without credentials", () => {
    warnings.length = 0;
    tetoDoRecuoDoEnv("sessenta", { nome: "QUEUE_IDLE_MAX_INTERVAL_MS", avisar: notify });
    const text = warnings.join(" ");
    expect(text).toContain("sessenta");
    expect(text).toContain("QUEUE_POLL_INTERVAL_MS");
    expect(text.toLowerCase()).toContain("desligado");
  });
});

describe("the real worker env (loadEnv) accepts invalid input without breaking boot", () => {
  it("(c) QUEUE_IDLE_MAX_INTERVAL_MS=abc does not throw and falls back to disabled", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { loadEnv } = await import("@/lib/agent-engine/env");
    const base: NodeJS.ProcessEnv = {
      NODE_ENV: "test",
      SUPABASE_DB_URL: "postgresql://u:p@localhost:5432/db",
      NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "service-key",
    };

    expect(() => loadEnv({ ...base, QUEUE_IDLE_MAX_INTERVAL_MS: "abc" })).not.toThrow();
    expect(
      loadEnv({ ...base, QUEUE_IDLE_MAX_INTERVAL_MS: "abc" }).QUEUE_IDLE_MAX_INTERVAL_MS,
    ).toBeUndefined();
    expect(() => loadEnv({ ...base, QUEUE_POLL_INTERVAL_MS: "dois segundos" })).not.toThrow();
    expect(
      loadEnv({ ...base, QUEUE_POLL_INTERVAL_MS: "dois segundos" }).QUEUE_POLL_INTERVAL_MS,
    ).toBe(2_000);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
