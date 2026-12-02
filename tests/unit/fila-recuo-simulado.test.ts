import { describe, expect, it } from "vitest";

import { rodarLoopDaFila } from "@/lib/agent-engine/queue/loop";
import type { Logger } from "@/lib/agent-engine/obs/logger";

const HORIZONTE_MS = 600_000;
const BASE_MS = 2_000;
const CEILING_MS = 60_000;

function logMudo(): Logger {
  const noop = (): void => undefined;
  return { info: noop, warn: noop, error: noop, debug: noop } as unknown as Logger;
}

async function harness(options: {
  respostaDoRelogio: (query: number) => number | null;
  tetoMs?: number | undefined;
  horizonteMs?: number;
}): Promise<{ consultas: number; dormidas: number[] }> {
  const horizonte = options.horizonteMs ?? HORIZONTE_MS;
  let now = 0;
  let queries = 0;
  const dormidas: number[] = [];

  await rodarLoopDaFila<{ id: string }>({
    relogio: async () => {
      queries += 1;
      return options.respostaDoRelogio(queries - 1);
    },
    claimar: async () => [],
    aoClaimar: () => undefined,
    soneca: {
      acordar: () => undefined,
      geracao: () => 0,
      dormir: async (ms: number) => {
        dormidas.push(ms);
        now += ms;
      },
    },
    deveParar: () => now >= horizonte,
    intervalos: { ociosoMs: BASE_MS, retryMs: 250, ociosoMaxMs: options.tetoMs },
    log: logMudo(),
  });

  return { consultas: queries, dormidas };
}

describe("(e) queue loop with doubled clock — the setback saves appointments without delaying work", () => {
  it("empty queue: with a ceiling, the loop makes MUCH fewer queries in the same period", async () => {
    const withoutIndent = await harness({ respostaDoRelogio: () => null });
    const withIndent = await harness({ respostaDoRelogio: () => null, tetoMs: CEILING_MS });


    expect(withoutIndent.consultas).toBeGreaterThanOrEqual(290);

    expect(withIndent.consultas).toBeLessThanOrEqual(20);
    expect(withIndent.consultas).toBeLessThan(withoutIndent.consultas / 10);

    for (const ms of withIndent.dormidas) expect(ms).toBeLessThanOrEqual(CEILING_MS);
    expect(withIndent.dormidas.slice(0, 6)).toEqual([250, 2_000, 4_000, 8_000, 16_000, 32_000]);
  });

  it("with work scheduled, the loop makes EXACTLY the same appointments as today's pace", async () => {
    const withoutCeiling = await harness({ respostaDoRelogio: () => 60_000 });
    const withCeiling = await harness({ respostaDoRelogio: () => 60_000, tetoMs: CEILING_MS });

    expect(withCeiling.consultas).toBe(withoutCeiling.consultas);

    for (const ms of withCeiling.dormidas) expect(ms).toBeLessThanOrEqual(BASE_MS);
  });

  it("(b) on the wire: a hard pass resets the recoil and the next hold returns to the floor", async () => {


    const { dormidas } = await harness({
      respostaDoRelogio: (query) => (query < 3 ? null : 60_000),
      tetoMs: CEILING_MS,
      horizonteMs: 40_000,
    });

    expect(dormidas.slice(0, 4)).toEqual([250, 2_000, 4_000, 8_000]);
    expect(dormidas[4]).toBe(BASE_MS);
  });
});
