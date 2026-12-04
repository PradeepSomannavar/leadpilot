import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type http from "node:http";
import type pg from "pg";

vi.mock("@/lib/agent-engine/obs/metrics", () => ({
  profundidadeDaFilaViva: async () => ({ pending: 0, running: 0 }),
  metricsSnapshot: async () => ({}),
}));
vi.mock("@/lib/agent-engine/edge/crm/session-watchdog", () => ({
  sessionHealthMetrics: async () => [],
}));

import type { Logger } from "@/lib/agent-engine/obs/logger";

import { createHealthzServer } from "./healthz";
import {
  _reiniciarVigilanciaDoDrain,
  prontidaoDoDrainDaIa,
  runDrainLoop,
  type DrainKnobs,
} from "@/lib/agent-engine/edge/crm/drain";


const KNOBS: DrainKnobs = {
  batchSize: 20,
  intervalMs: 5,
  idleIntervalMs: 20,
  debounceMs: 0,
  reapTimeoutMs: 1_000,
};

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as Logger;


const poolThatNeverResponde = () =>
  ({ query: () => new Promise(() => {}) }) as unknown as pg.Pool;

const poolOcioso = () => ({ query: async () => ({ rows: [] }) }) as unknown as pg.Pool;

interface BodyHealthz {
  status: string;
  db: string;
  ia_drain: { ultimo_tick_ha_ms: number | null; limite_ms: number | null; parado: boolean };
}

describe("drain loop × /healthz (#2505)", () => {
  let server: http.Server;
  let url: string;

  beforeAll(async () => {
    server = createHealthzServer(poolOcioso(), log, 60_000);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;
    url = `http://127.0.0.1:${port}/healthz`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  afterEach(() => {
    _reiniciarVigilanciaDoDrain();
  });

  it("control: loop that goes around responds 200 with healthy `ia_drain`", async () => {
    const abort = new AbortController();
    const loop = runDrainLoop(poolOcioso(), KNOBS, log, abort.signal);

    await new Promise((resolve) => setTimeout(resolve, 500));

    const response = await fetch(url);
    const body = (await response.json()) as BodyHealthz;
    expect(response.status).toBe(200);
    expect(body.status).toBe("ok");
    expect(body.ia_drain.parado).toBe(false);
    expect(body.ia_drain.ultimo_tick_ha_ms).toBeGreaterThanOrEqual(0);
    expect(body.ia_drain.limite_ms).toBe(KNOBS.idleIntervalMs * 20);

    abort.abort();
    await loop;
  });

  it("⭐ stuck tick (promise that never resolves): 503 `degraded` after limit", async () => {
    const abort = new AbortController();


    void runDrainLoop(poolThatNeverResponde(), KNOBS, log, abort.signal);

    await new Promise((resolve) => setTimeout(resolve, 450));

    const response = await fetch(url);
    const body = (await response.json()) as BodyHealthz;

    expect(response.status, "healthz verde com o laço travado é o defeito da issue").toBe(503);
    expect(body.status).toBe("degraded");
    expect(body.db, "o banco está ok — o degradado é o LAÇO").toBe("ok");
    expect(body.ia_drain.parado).toBe(true);
    expect(body.ia_drain.limite_ms).toBe(KNOBS.idleIntervalMs * 20);

    abort.abort();
  });

  it("loop that has not yet started is not 'stopped' (worker just added)", async () => {
    _reiniciarVigilanciaDoDrain();

    const response = await fetch(url);
    const body = (await response.json()) as BodyHealthz;

    expect(response.status).toBe(200);
    expect(body.ia_drain).toMatchObject({ ultimo_tick_ha_ms: null, parado: false });

    expect(prontidaoDoDrainDaIa().parado).toBe(false);
  });
});
