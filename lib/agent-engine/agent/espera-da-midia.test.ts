import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { acordarLacoDeEventLog: wakeLoopOfEventLog } = vi.hoisted(() => ({ acordarLacoDeEventLog: vi.fn() }));
vi.mock("@/lib/event-log/sinal-de-trabalho", () => ({ acordarLacoDeEventLog: wakeLoopOfEventLog }));

import {
  INTERVALO_DA_ESPERA_MS,
  esperarMidiaDerivavel,
  type ResultadoDaEsperaDaMidia,
} from "@/lib/agent-engine/agent/espera-da-midia";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONVERSATION = "33333333-3333-4333-8333-333333333333";

function logFake() {
  const info = vi.fn();
  const warn = vi.fn();
  return {
    info,
    warn,
    error: vi.fn(),
    frases: () => [...info.mock.calls, ...warn.mock.calls].map((c) => String(c[0])),
    campos: () => [...info.mock.calls, ...warn.mock.calls].map((c) => c[1] as Record<string, unknown>),
  };
}

function poolInQueue(states: ({ tipo: string; quando: string } | null)[]) {
  let i = 0;
  const query = vi.fn(async () => {
    const state = states[Math.min(i, states.length - 1)] ?? null;
    i += 1;
    if (state === null) return { rows: [] };
    return {
      rows: [{ type: state.tipo, media_derived_status: "pending", quando: state.quando }],
    };
  });
  return { pool: { query } as never, consultas: () => query.mock.calls.length };
}


const outcome = (r: ResultadoDaEsperaDaMidia): string => r.desfecho;

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("esperarMidiaDerivavel", () => {
  it("no pending media: returns immediately without sleeping or waking the loop", async () => {
    const { pool, consultas: queries } = poolInQueue([null]);
    const sleepLocal = vi.fn(async () => {});
    const log = logFake();

    const r = await esperarMidiaDerivavel(pool, {
      organizationId: ORG,
      conversationId: CONVERSATION,
      prazoMs: Date.now() + 60_000,
      log,
      sleep: sleepLocal,
    });

    expect(outcome(r)).toBe("sem_midia_pendente");
    expect(queries()).toBe(1);
    expect(sleepLocal).not.toHaveBeenCalled();
    expect(wakeLoopOfEventLog).not.toHaveBeenCalled();
  });

  it("media derived while waiting: continues with 'derivacao_concluida' and wakes the derivation loop", async () => {
    const nowLocal = new Date().toISOString();
    const { pool, consultas: queriesLocal } = poolInQueue([
      { tipo: "audio", quando: nowLocal },
      { tipo: "audio", quando: nowLocal },
      null,
    ]);
    const slept: number[] = [];
    const sleepLocal2 = vi.fn(async (ms: number) => {
      slept.push(ms);
    });
    const log = logFake();

    const r = await esperarMidiaDerivavel(pool, {
      organizationId: ORG,
      conversationId: CONVERSATION,
      prazoMs: Date.now() + 60_000,
      log,
      sleep: sleepLocal2,
    });

    expect(outcome(r)).toBe("derivacao_concluida");
    expect(r.tipo).toBe("audio");
    expect(r.recheques).toBe(2);
    expect(queriesLocal()).toBe(3);
    expect(slept).toEqual([INTERVALO_DA_ESPERA_MS, INTERVALO_DA_ESPERA_MS]);


    expect(wakeLoopOfEventLog).toHaveBeenCalledTimes(2);
  });

  it("expired turn deadline: stops at the budget and NAMES the outcome", async () => {
    const nowLocal2 = new Date().toISOString();
    const { pool } = poolInQueue([{ tipo: "audio", quando: nowLocal2 }]);
    let clock = 1_000_000;
    const sleptLocal: number[] = [];
    const sleepLocal3 = vi.fn(async (ms: number) => {
      sleptLocal.push(ms);
      clock += ms;
    });
    const log = logFake();

    const r = await esperarMidiaDerivavel(pool, {
      organizationId: ORG,
      conversationId: CONVERSATION,
      prazoMs: clock + 3_000,
      intervaloMs: 1_000,
      agoraMs: () => clock,
      log,
      sleep: sleepLocal3,
    });

    expect(outcome(r)).toBe("teto_da_espera");

    expect(sleptLocal).toEqual([1_000, 1_000, 1_000]);
    expect(r.esperou_ms).toBe(3_000);
    expect(log.campos().some((c) => c?.["desfecho"] === "teto_da_espera")).toBe(true);
    expect(log.frases().some((f) => f.includes("teto da espera"))).toBe(true);
  });

  it("media stuck beyond the cap does not hold the turn for an unrelated problem", async () => {
    const old = new Date(Date.now() - 10 * 60_000).toISOString();
    const { pool } = poolInQueue([{ tipo: "image", quando: old }]);
    const sleepLocal4 = vi.fn(async () => {});
    const log = logFake();

    const r = await esperarMidiaDerivavel(pool, {
      organizationId: ORG,
      conversationId: CONVERSATION,
      prazoMs: Date.now() + 60_000,
      log,
      sleep: sleepLocal4,
    });

    expect(outcome(r)).toBe("teto_da_espera");
    expect(r.tipo).toBe("image");
    expect(sleepLocal4).not.toHaveBeenCalled();
    expect(log.frases().some((f) => f.includes("teto da espera"))).toBe(true);
  });

  it("a stopped clock cannot loop forever: recheck count also limits waiting", async () => {
    const nowLocal3 = new Date().toISOString();
    const { pool, consultas: queriesLocal2 } = poolInQueue([{ tipo: "audio", quando: nowLocal3 }]);
    const log = logFake();

    const r = await esperarMidiaDerivavel(pool, {
      organizationId: ORG,
      conversationId: CONVERSATION,
      prazoMs: Number.MAX_SAFE_INTEGER,
      intervaloMs: 1_000,

      agoraMs: () => 1_000_000,
      log,
      sleep: async () => {},
    });

    expect(outcome(r)).toBe("teto_da_espera");
    expect(r.recheques).toBeLessThanOrEqual(121);
    expect(queriesLocal2()).toBeLessThanOrEqual(122);
  });
});
