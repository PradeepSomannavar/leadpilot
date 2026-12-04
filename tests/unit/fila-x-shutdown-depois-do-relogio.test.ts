import { describe, expect, it, vi } from "vitest";

import type { Logger } from "@/lib/agent-engine/obs/logger";
import { rodarLoopDaFila } from "@/lib/agent-engine/queue/loop";
import type { SonecaDaFila } from "@/lib/agent-engine/queue/soneca";

const INTERVALOS = { ociosoMs: 2_000, retryMs: 250, ociosoMaxMs: 60_000 };


function sonecaInerte(): SonecaDaFila {
  return { acordar: () => undefined, geracao: () => 0, dormir: async () => undefined };
}

function logSpy(): Logger {
  const noop = (): void => undefined;
  return { info: noop, warn: noop, error: noop };
}

describe("queue × shutdown", () => {
  it("stop DURING pending clock: no new claims open transaction", async () => {
    let stopped = false;
    const claimsAfterOfStop: number[] = [];
    const claimar = vi.fn(async () => {
      if (stopped) claimsAfterOfStop.push(1);
      return [];
    });


    const clock = vi.fn(async () => {
      stopped = true;
      return 0;
    });

    await rodarLoopDaFila({
      relogio: clock,
      claimar,
      aoClaimar: () => undefined,
      soneca: sonecaInerte(),
      deveParar: () => stopped,
      intervalos: INTERVALOS,
      log: logSpy(),
    });

    expect(
      claimsAfterOfStop,
      "o laço claimou DEPOIS do relógio ter dito que o shutdown já tinha chegado",
    ).toHaveLength(0);
    expect(claimar, "só o claim do boot — o de depois do relógio não nasce").toHaveBeenCalledTimes(1);
  });

  it("claim already started ends and dispatches — the lease is not dropped in the middle", async () => {
    let stopped = false;
    const despachados: { id: string }[] = [];
    const claimar = vi.fn(async () => {
      stopped = true;
      return [{ id: "job-9" }];
    });

    await rodarLoopDaFila({
      relogio: async () => 0,
      claimar,
      aoClaimar: (jobs) => void despachados.push(...jobs),
      soneca: sonecaInerte(),
      deveParar: () => stopped,
      intervalos: INTERVALOS,
      log: logSpy(),
    });

    expect(despachados, "o claim em curso foi abandonado com o lease aberto").toEqual([{ id: "job-9" }]);
  });
});
