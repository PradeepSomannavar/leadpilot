import { describe, expect, it } from "vitest";

import type { Logger } from "@/lib/agent-engine/obs/logger";
import { rodarLoopDaFila } from "@/lib/agent-engine/queue/loop";
import { criarSonecaDaFila, type SonecaDaFila } from "@/lib/agent-engine/queue/soneca";

const INTERVALOS = { ociosoMs: 2_000, retryMs: 250, ociosoMaxMs: 60_000 };

const DEBOUNCE_MS = 8_000;

function logSpy(): Logger {
  const noop = (): void => undefined;
  return { info: noop, warn: noop, error: noop };
}

interface SonecaRegistered {
  pedida: number;
  inicio: number;
}

function buildWorld() {
  const state = {
    agora: 0,

    pendentes: [] as number[],

    claims: [] as number[],

    sonecas: [] as SonecaRegistered[],
    parado: false,
  };
  const timers: { em: number; resolver: () => void }[] = [];



  const drenar = async (): Promise<void> => {
    for (let i = 0; i < 4; i += 1) await new Promise((resolve) => setImmediate(resolve));
  };

  const soneca = criarSonecaDaFila({
    dormirCru: (ms) =>
      new Promise<void>((resolve) => {
        state.sonecas.push({ pedida: ms, inicio: state.agora });
        timers.push({ em: state.agora + ms, resolver: resolve });
      }),
  });

  const next = (): number | null =>
    state.pendentes.length === 0 ? null : Math.min(...state.pendentes);

  return {
    estado: state,
    soneca,

    enfileirar(insideOfMs: number, acordando = true): void {
      state.pendentes.push(state.agora + insideOfMs);
      if (acordando) soneca.acordar();
    },

    async avancar(ms: number): Promise<void> {
      const target = state.agora + ms;
      for (let voltas = 0; voltas < 100_000; voltas += 1) {
        await drenar();
        const won = timers.filter((t) => t.em <= target).sort((a, b) => a.em - b.em)[0];
        if (won === undefined) break;
        timers.splice(timers.indexOf(won), 1);
        state.agora = won.em;
        won.resolver();
      }
      state.agora = target;
      await drenar();
    },
    async rodar(): Promise<void> {
      await rodarLoopDaFila<{ id: string }>({
        relogio: async () => {
          const inValue = next();
          return inValue === null ? null : inValue - state.agora;
        },
        claimar: async () => {
          const inValue = next();
          if (inValue === null || inValue > state.agora) return [];
          state.pendentes = state.pendentes.filter((p) => p !== inValue);
          state.claims.push(state.agora);
          return [{ id: `job-${state.claims.length}` }];
        },
        aoClaimar: () => undefined,
        soneca,
        deveParar: () => state.parado,
        intervalos: INTERVALOS,
        log: logSpy(),
      });
    },
  };
}

async function script(arrival: number, withWake: boolean): Promise<number> {
  const world = buildWorld();
  const loop = world.rodar();

  await world.avancar(arrival);
  world.enfileirar(DEBOUNCE_MS, withWake);

  await world.avancar(61_000);
  world.estado.parado = true;
  await world.avancar(61_000);
  await loop;

  const expiration = arrival + DEBOUNCE_MS;
  const claim = world.estado.claims[0];
  expect(claim, "o job nunca foi claimado").toBeDefined();
  return claim! - expiration;
}

describe("the queue wakes up when work arrives (#3688)", () => {
  it("NO wake control: reproduces the maintainer table (49.25 s and 24.25 s)", async () => {
    expect(await script(125_000, false)).toBe(49_250);
    expect(await script(330_000, false)).toBe(24_250);
  });

  it.each([125_000, 330_000])(
    "WITH wake, arrival at %i ms: claim NOT EXPIRY, zero delay",
    async (arrival) => {


      expect(await script(arrival, true)).toBe(0);
    },
  );

  it("wake CUTS the 60-s nap — the next one starts at the finish, not at the end of it", async () => {
    const world = buildWorld();
    const loop = world.rodar();
    await world.avancar(125_000);


    const inCourse = world.estado.sonecas.at(-1);
    expect(inCourse, "o laço não estava dormindo na chegada").toEqual({ pedida: 60_000, inicio: 122_250 });

    world.enfileirar(DEBOUNCE_MS);
    await world.avancar(20_000);



    const after = world.estado.sonecas.at(-1);
    expect(after?.inicio, "a soneca seguinte só começou depois da de 60 s terminar").toBeLessThan(182_250);
    expect(world.estado.claims).toEqual([133_000]);

    world.estado.parado = true;
    await world.avancar(61_000);
    await loop;
  });

  it("wake without anyone sleeping is CONSUMED — the next nap sleeps completely", async () => {
    const requests: number[] = [];
    const conclude: (() => void)[] = [];
    const soneca = criarSonecaDaFila({
      dormirCru: (ms) =>
        new Promise<void>((resolve) => {
          requests.push(ms);
          conclude.push(resolve);
        }),
    });

    soneca.acordar();
    soneca.acordar();

    let finished = false;
    const dormida = soneca.dormir(60_000).then(() => {
      finished = true;
    });
    await new Promise((resolve) => setImmediate(resolve));

    expect(requests, "o wake pendente cortou a soneca no nascimento").toEqual([60_000]);
    expect(finished, "a soneca saiu antes de completar o tempo pedido").toBe(false);

    conclude[0]!();
    await dormida;
  });

  it("two wakes in a row cut ONE nap, and do not carry over to the next", async () => {
    const requests: number[] = [];
    const conclude: (() => void)[] = [];
    const soneca = criarSonecaDaFila({
      dormirCru: (ms) =>
        new Promise<void>((resolve) => {
          requests.push(ms);
          conclude.push(resolve);
        }),
    });

    const first = soneca.dormir(60_000);
    soneca.acordar();
    soneca.acordar();
    await first;


    let finished = false;
    const second = soneca.dormir(60_000).then(() => {
      finished = true;
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(finished, "o segundo wake ficou pendente e cortou a soneca seguinte").toBe(false);

    conclude[1]!();
    await second;
    expect(requests).toEqual([60_000, 60_000]);
  });

  it("wake that arrives DURING the claim does not let the back sleep", async () => {
    const requests: number[] = [];
    const clock = async (): Promise<number | null> => 8_000;
    let claims = 0;
    let generation = 0;
    const soneca: SonecaDaFila = {
      acordar: () => void (generation += 1),
      geracao: () => generation,
      dormir: async (ms) => void requests.push(ms),
    };
    let rodadas = 0;

    await rodarLoopDaFila<{ id: string }>({
      relogio: clock,
      claimar: async () => {
        claims += 1;

        if (claims === 1) soneca.acordar();
        return [];
      },
      aoClaimar: () => void (rodadas += 1),
      soneca,
      deveParar: () => rodadas >= 2,
      intervalos: INTERVALOS,
      log: logSpy(),
    });

    expect(requests).toEqual([2_000]);


    expect(claims).toBe(1);
  });
});

describe("shutdown continues immediately (#2823)", () => {
  it("abort cuts the nap in progress, without waiting for the ceiling", async () => {
    const control = new AbortController();
    const soneca = criarSonecaDaFila({ signal: control.signal });
    const start = Date.now();
    const dormida = soneca.dormir(60_000);
    setTimeout(() => control.abort(), 20);

    await expect(dormida).rejects.toThrow();


    expect(Date.now() - start).toBeLessThan(1_000);
  });

  it("the entire LOOP exits on abort in milliseconds, not at the end of the snooze", async () => {
    const control = new AbortController();
    const soneca = criarSonecaDaFila({ signal: control.signal });
    let stopped = false;
    control.signal.addEventListener("abort", () => {
      stopped = true;
    });

    const start = Date.now();
    const loop = rodarLoopDaFila<{ id: string }>({
      relogio: async () => null,
      claimar: async () => [],
      aoClaimar: () => undefined,
      soneca,
      deveParar: () => stopped,
      intervalos: INTERVALOS,
      log: logSpy(),
    });
    setTimeout(() => control.abort(), 20);



    await expect(loop).resolves.toBeUndefined();
    expect(Date.now() - start).toBeLessThan(1_000);
  });

  it("wake before abort leaves no orphan rejection (the loser of the race)", async () => {
    const control = new AbortController();
    const soneca = criarSonecaDaFila({ signal: control.signal });
    const dormida = soneca.dormir(60_000);
    soneca.acordar();
    await expect(dormida).resolves.toBeUndefined();
    control.abort();
    await new Promise((resolve) => setTimeout(resolve, 20));


    await expect(soneca.dormir(60_000)).rejects.toThrow();
  });
});
