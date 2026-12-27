import { describe, it, expect } from "vitest";

import {
  clampWait,
  collectAdaptiveWaits,
  plannedWaitFor,
  buildTimingPlan,
} from "./timing-plan";
import type { FlowNode } from "./graph-schema";

const NOW = new Date("2026-08-10T12:00:00.000Z");

function waitSmart(id: string, min: number, max: number, guidance?: string): FlowNode {
  return {
    id,
    type: "wait",
    label: `Espera ${id}`,
    position: { x: 0, y: 0 },
    config: { mode: "smart", min_ms: min, max_ms: max, ...(guidance !== undefined ? { guidance } : {}) },
  };
}

const WAIT_FIXED: FlowNode = {
  id: "wf",
  type: "wait",
  label: "Espera fixa",
  position: { x: 0, y: 0 },
  config: { mode: "fixed", duration_ms: 300_000 },
};

const TRIGGER: FlowNode = { id: "t1", type: "trigger", label: "Start", position: { x: 0, y: 0 }, config: {} };

describe("coletarEsperasAdaptativas", () => {
  it("collects adaptive waits in graph order with individual guidance", () => {
    const waits = collectAdaptiveWaits([
      TRIGGER,
      waitSmart("w1", 600_000, 1_800_000, "não insistir de madrugada"),
      WAIT_FIXED,
      waitSmart("w2", 3_600_000, 86_400_000),
    ]);
    expect(waits).toEqual([
      { node_id: "w1", label: "Espera w1", min_ms: 600_000, max_ms: 1_800_000, guidance: "não insistir de madrugada" },
      { node_id: "w2", label: "Espera w2", min_ms: 3_600_000, max_ms: 86_400_000 },
    ]);
  });

  it("no adaptive waits returns empty and avoids model calls", () => {
    expect(collectAdaptiveWaits([TRIGGER, WAIT_FIXED])).toEqual([]);
  });
});

describe("clampEspera", () => {
  it("retains in-range values", () => {
    expect(clampWait(900_000, 600_000, 1_800_000)).toEqual({ escolhido_ms: 900_000, clampado: false });
  });

  it("clamps above maximum", () => {
    expect(clampWait(10_000_000, 600_000, 1_800_000)).toEqual({ escolhido_ms: 1_800_000, clampado: true });
  });

  it("clamps below minimum", () => {
    expect(clampWait(1_000, 600_000, 1_800_000)).toEqual({ escolhido_ms: 600_000, clampado: true });
  });

  it("nonfinite numbers safely use minimum without overlong waits", () => {
    expect(clampWait(Number.NaN, 600_000, 1_800_000)).toEqual({ escolhido_ms: 600_000, clampado: false });
    expect(clampWait(Number.POSITIVE_INFINITY, 600_000, 1_800_000)).toEqual({
      escolhido_ms: 600_000,
      clampado: false,
    });
  });
});

describe("montarTimingPlan", () => {
  const waitsLocal = [
    { node_id: "w1", label: "A", min_ms: 600_000, max_ms: 1_800_000 },
    { node_id: "w2", label: "B", min_ms: 3_600_000, max_ms: 86_400_000 },
  ];

  it("clamps against GRAPH and records preclamp AI request", () => {
    const plan = buildTimingPlan({
      esperas: waitsLocal,
      propostas: [{ node_id: "w1", aguardar_ms: 3 * 86_400_000, motivo: "esperar 3 dias" }],
      modelo: "anthropic/claude-sonnet-4-6",
      agora: NOW,
    });
    expect(plan.esperas.w1).toEqual({
      escolhido_ms: 1_800_000,
      min_ms: 600_000,
      max_ms: 1_800_000,
      proposto_ms: 3 * 86_400_000,
      clampado: true,
      motivo: "esperar 3 dias",
    });
    expect(plan.modelo).toBe("anthropic/claude-sonnet-4-6");
    expect(plan.decidido_em).toBe(NOW.toISOString());
  });

  it("unproposed waits remain OUTSIDE plan for later maximum fallback", () => {
    const planLocal = buildTimingPlan({
      esperas: waitsLocal,
      propostas: [{ node_id: "w1", aguardar_ms: 900_000, motivo: "ok" }],
      modelo: "m",
      agora: NOW,
    });
    expect(Object.keys(planLocal.esperas)).toEqual(["w1"]);
  });

  it("ignores proposals for nonadaptive nodes", () => {
    const planLocal2 = buildTimingPlan({
      esperas: waitsLocal,
      propostas: [{ node_id: "fantasma", aguardar_ms: 900_000, motivo: "x" }],
      modelo: "m",
      agora: NOW,
    });
    expect(planLocal2.esperas).toEqual({});
  });
});

describe("esperaPlanejadaDe", () => {
  const planLocal3 = buildTimingPlan({
    esperas: [{ node_id: "w1", label: "A", min_ms: 600_000, max_ms: 1_800_000 }],
    propostas: [{ node_id: "w1", aguardar_ms: 900_000, motivo: "ok" }],
    modelo: "m",
    agora: NOW,
  });

  it("returns requested node wait", () => {
    expect(plannedWaitFor(planLocal3, "w1")?.escolhido_ms).toBe(900_000);
  });

  it("absent plan nodes return null", () => {
    expect(plannedWaitFor(planLocal3, "w9")).toBeNull();
  });

  it("null/undefined return null for legacy enrollments", () => {
    expect(plannedWaitFor(null, "w1")).toBeNull();
    expect(plannedWaitFor(undefined, "w1")).toBeNull();
  });



  it("corrupt JSONB returns null without throwing", () => {
    expect(plannedWaitFor({ esperas: "isto não é objeto" }, "w1")).toBeNull();
    expect(plannedWaitFor("nem é objeto", "w1")).toBeNull();
    expect(plannedWaitFor({ esperas: { w1: { escolhido_ms: "muito tempo" } } }, "w1")).toBeNull();
    expect(plannedWaitFor(42, "w1")).toBeNull();
  });
});
