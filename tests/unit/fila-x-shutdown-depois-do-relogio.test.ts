import { describe, expect, it, vi } from "vitest";

import type { Logger } from "@/lib/agent-engine/obs/logger";
import { rodarLoopDaFila } from "@/lib/agent-engine/queue/loop";
import type { SonecaDaFila } from "@/lib/agent-engine/queue/soneca";

const INTERVALOS = { ociosoMs: 2_000, retryMs: 250, ociosoMaxMs: 60_000 };

/** Soneca inerte: o roteiro destes testes nunca chega a dormir de verdade. */
function sonecaInerte(): SonecaDaFila {
  return { acordar: () => undefined, geracao: () => 0, dormir: async () => undefined };
}

function logSpy(): Logger {
  const noop = (): void => undefined;
  return { info: noop, warn: noop, error: noop };
}

describe("fila × shutdown", () => {
  it("parar DURANTE o relógio pendente: nenhum claim novo abre transação", async () => {
    let parado = false;
    const claimsDepoisDeParar: number[] = [];
    const claimar = vi.fn(async () => {
      if (parado) claimsDepoisDeParar.push(1);
      return [];
    });
    // O shutdown chega enquanto a consulta do relógio está em voo: ela devolve
    // `0` (há trabalho VENCIDO) — o estado em que o claim seguiria sem a guarda.
    const relogio = vi.fn(async () => {
      parado = true;
      return 0;
    });

    await rodarLoopDaFila({
      relogio,
      claimar,
      aoClaimar: () => undefined,
      soneca: sonecaInerte(),
      deveParar: () => parado,
      intervalos: INTERVALOS,
      log: logSpy(),
    });

    expect(
      claimsDepoisDeParar,
      "o laço claimou DEPOIS do relógio ter dito que o shutdown já tinha chegado",
    ).toHaveLength(0);
    expect(claimar, "só o claim do boot — o de depois do relógio não nasce").toHaveBeenCalledTimes(1);
  });

  it("claim já iniciado termina e despacha — o lease não é largado no meio", async () => {
    let parado = false;
    const despachados: { id: string }[] = [];
    const claimar = vi.fn(async () => {
      parado = true;
      return [{ id: "job-9" }];
    });

    await rodarLoopDaFila({
      relogio: async () => 0,
      claimar,
      aoClaimar: (jobs) => void despachados.push(...jobs),
      soneca: sonecaInerte(),
      deveParar: () => parado,
      intervalos: INTERVALOS,
      log: logSpy(),
    });

    expect(despachados, "o claim em curso foi abandonado com o lease aberto").toEqual([{ id: "job-9" }]);
  });
});
