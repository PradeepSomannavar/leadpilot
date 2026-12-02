import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import { warmupCapFor } from "@/lib/agent-engine/pacing/engine";
import {
  FATOR_DA_ESTEIRA_FRIA,
  proximoEnvioDaEsteiraFria,
  tetoDiarioDaEsteiraFria,
} from "@/lib/prospecting/ritmo-da-esteira-fria";

const ROOT = path.resolve(__dirname, "../..");

describe("the cold mat daily ceiling", () => {
  it("is a fraction of the roof of the house — and the fraction is that of the doctrine", () => {
    for (const days of [0, 4, 8, 15]) {
      const ofHome = warmupCapFor(days, PACING_DEFAULTS.warmupDailyCaps)!;
      expect(tetoDiarioDaEsteiraFria(PACING_DEFAULTS, days)).toBe(
        Math.floor(ofHome / FATOR_DA_ESTEIRA_FRIA),
      );
    }
  });

  it("on the FIRST day of a number, it is 5 and not 20", () => {

    expect(warmupCapFor(0, PACING_DEFAULTS.warmupDailyCaps)).toBe(20);
    expect(tetoDiarioDaEsteiraFria(PACING_DEFAULTS, 0)).toBe(5);
  });

  it("comes with the installation knobs instead of having its own table", () => {


    const apertado = {
      ...PACING_DEFAULTS,
      warmupDailyCaps: [{ minAgeDays: 0, cap: 8 }],
    };
    expect(tetoDiarioDaEsteiraFria(apertado, 0)).toBe(2);
  });

  it("never rounds to zero — this would STOP the treadmill instead of slowing it down", () => {


    const minusculo = { ...PACING_DEFAULTS, warmupDailyCaps: [{ minAgeDays: 0, cap: 2 }] };
    expect(tetoDiarioDaEsteiraFria(minusculo, 0)).toBe(1);
  });

  it("after the warm-up, there is no ceiling — the operator is the one who limits", () => {
    expect(warmupCapFor(31, PACING_DEFAULTS.warmupDailyCaps)).toBeNull();
    expect(tetoDiarioDaEsteiraFria(PACING_DEFAULTS, 31)).toBeNull();
  });
});

describe("the interval between approaches varies", () => {
  const now = new Date("2026-09-19T12:00:00Z");

  it("adds jitter to the interval — the exact cadence is a robot signature", () => {
    const withoutJitter = now.getTime() + 5 * 60_000;
    const withMaximum = proximoEnvioDaEsteiraFria(now, 5, PACING_DEFAULTS, () => 0.999999);
    expect(withMaximum.getTime()).toBe(withoutJitter + PACING_DEFAULTS.jitterMaxMs);


    const withMinimum = proximoEnvioDaEsteiraFria(now, 5, PACING_DEFAULTS, () => 0);
    expect(withMinimum.getTime()).toBe(withoutJitter);
  });

  it("jitter only DELAYS — advancing would breach the operator's minimum interval", () => {
    const base = now.getTime() + 5 * 60_000;
    for (const r of [0, 0.5, 0.999999]) {
      const t = proximoEnvioDaEsteiraFria(now, 5, PACING_DEFAULTS, () => r).getTime();
      expect(t).toBeGreaterThanOrEqual(base);
      expect(t).toBeLessThanOrEqual(base + PACING_DEFAULTS.jitterMaxMs);
    }
  });

  it("two consecutive schedules do not fall in the same millisecond", () => {

    const amostras = new Set(
      Array.from({ length: 40 }, () =>
        proximoEnvioDaEsteiraFria(now, 5, PACING_DEFAULTS).getTime(),
      ),
    );
    expect(amostras.size).toBeGreaterThan(1);
  });
});

describe("the worker uses both — perfect module and turning it off doesn't fix anything", () => {
  const worker = fs.readFileSync(path.join(ROOT, "lib/prospecting/worker.ts"), "utf8");

  it("consult the cold mat ceiling before shipping", () => {
    expect(worker).toMatch(/tetoDiarioDaEsteiraFria\(/);
    expect(worker).toMatch(/count\.total >= tetoFrio/);
  });

  it("schedules the next send WITH jitter, and no longer with the raw interval", () => {
    expect(worker).toMatch(/proximoEnvioDaEsteiraFria\(/);
    expect(
      worker.includes("next_send_at=now()+($3::int*interval '1 minute')"),
      "o agendamento voltou a ser exato, sem jitter",
    ).toBe(false);
  });
});
