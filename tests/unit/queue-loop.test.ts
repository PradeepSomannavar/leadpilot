import { describe, expect, it, vi } from "vitest";

import { intervaloDeEspera, rodarLoopDaFila } from "@/lib/agent-engine/queue/loop";
import { loadEnv } from "@/lib/agent-engine/env";
import type { SonecaDaFila } from "@/lib/agent-engine/queue/soneca";
import type { Logger } from "@/lib/agent-engine/obs/logger";

function logSpy(): Logger & { erros: { msg: string }[] } {
  const erros: { msg: string }[] = [];
  const noop = (): void => undefined;
  return {
    info: noop,
    warn: noop,
    error: (msg: string) => void erros.push({ msg }),
    erros,
  } as unknown as Logger & { erros: { msg: string }[] };
}

const INTERVALOS = { ociosoMs: 2_000, retryMs: 250, ociosoMaxMs: 60_000 };

function sonecaDeMentira(
  dormiu: number[] = [],
  dormir: SonecaDaFila["dormir"] = async (ms) => void dormiu.push(ms),
): SonecaDaFila {
  return { acordar: () => undefined, geracao: () => 0, dormir };
}

function pararDepoisDe(n: number): { deveParar: () => boolean; contar: () => void } {
  let rodadas = 0;
  return { deveParar: () => rodadas >= n, contar: () => void rodadas++ };
}

describe("intervaloDeEspera", () => {
  it("primeira rodada com a fila vazia dorme o piso", () => {
    // Guarda o `case when` do relógio na camada JS: se `null` virasse 0 aqui, a
    // instalação parada voltaria a girar no ritmo curto — o defeito da issue.
    expect(intervaloDeEspera(null, INTERVALOS)).toBe(2_000);
    expect(intervaloDeEspera(null, INTERVALOS, 0)).toBe(2_000);
  });

  it("10 rodadas ociosas seguidas nunca passam de 60 s", () => {
    const esperas = Array.from({ length: 10 }, (_, rodadasOciosas) =>
      intervaloDeEspera(null, INTERVALOS, rodadasOciosas),
    );

    expect(esperas).toEqual([
      2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000, 60_000, 60_000, 60_000,
    ]);
    expect(Math.max(...esperas)).toBeLessThanOrEqual(60_000);
  });

  it("doc 242 (C): sem QUEUE_IDLE_MAX_INTERVAL_MS o recuo fica DESLIGADO", () => {
    const base: NodeJS.ProcessEnv = {
      NODE_ENV: "test",
      SUPABASE_DB_URL: "postgresql://u:p@localhost:5432/db",
      NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "service-key",
    };
    const rodadas = (envAtual: ReturnType<typeof loadEnv>) =>
      Array.from({ length: 10 }, (_, n) =>
        intervaloDeEspera(
          null,
          {
            ociosoMs: envAtual.QUEUE_POLL_INTERVAL_MS,
            retryMs: envAtual.QUEUE_CLAIM_RETRY_INTERVAL_MS,
            ociosoMaxMs: envAtual.QUEUE_IDLE_MAX_INTERVAL_MS,
          },
          n,
        ),
      );

    // `.env` antigo e `CHAVE=` vazia: piso fixo, como antes da #3688.
    for (const envAtual of [loadEnv(base), loadEnv({ ...base, QUEUE_IDLE_MAX_INTERVAL_MS: "" })]) {
      expect(envAtual.QUEUE_IDLE_MAX_INTERVAL_MS).toBeUndefined();
      expect(new Set(rodadas(envAtual))).toEqual(new Set([2_000]));
    }
    // Quem liga, recua até o teto que escolheu.
    expect(rodadas(loadEnv({ ...base, QUEUE_IDLE_MAX_INTERVAL_MS: "60000" })).at(-1)).toBe(60_000);
  });

  it("contador absurdo não vira Infinity nem NaN", () => {
    // `2 ** 1000` é Infinity; `Math.min(Infinity, teto)` salva, mas o laço não
    // pode depender disso para dormir o valor certo.
    expect(intervaloDeEspera(null, INTERVALOS, 1_000)).toBe(60_000);
    expect(intervaloDeEspera(null, INTERVALOS, -5)).toBe(2_000);
  });

  it("o recuo não vaza para os outros dois ramos", () => {
    expect(intervaloDeEspera(0, INTERVALOS, 7)).toBe(250);
    expect(intervaloDeEspera(-1, INTERVALOS, 7)).toBe(250);
    expect(intervaloDeEspera(500, INTERVALOS, 7)).toBe(500);
    expect(intervaloDeEspera(9_000, INTERVALOS, 7)).toBe(2_000);
  });

  it("job já vencido que o claim não pegou mantém o ritmo curto", () => {
    // Cap cheio ou lane ocupada: há trabalho esperando vaga. Recolher o ritmo
    // aqui custaria throughput no pico sem economizar nada no ocioso.
    expect(intervaloDeEspera(0, INTERVALOS)).toBe(250);
    expect(intervaloDeEspera(-1, INTERVALOS)).toBe(250);
  });

  it("job agendado à frente acorda NO VENCIMENTO, não no teto", () => {
    // É o ganho inteiro de perguntar QUANDO em vez de SE: trocar isto por
    // `ociosoMs` devolveria o jitter que a sonda booleana teria.
    expect(intervaloDeEspera(500, INTERVALOS)).toBe(500);
  });

  it("o teto limita a soneca de um job distante", () => {
    // Sem o Math.min o laço dormiria através da janela do INBOUND_DEBOUNCE_MS.
    expect(intervaloDeEspera(9_000, INTERVALOS)).toBe(2_000);
  });
});

describe("rodarLoopDaFila", () => {
  it("instalação parada NÃO abre transação de claim", async () => {
    const claimar = vi.fn(async () => []);
    const relogio = vi.fn(async () => null);
    const dormiu: number[] = [];
    const { deveParar, contar } = pararDepoisDe(4);

    await rodarLoopDaFila({
      relogio,
      claimar,
      aoClaimar: contar,
      soneca: sonecaDeMentira(dormiu),
      deveParar,
      intervalos: INTERVALOS,
      log: logSpy(),
    });

    expect(claimar).toHaveBeenCalledTimes(1);
    expect(relogio).toHaveBeenCalledTimes(3);
    expect(dormiu).toEqual([250, 2_000, 4_000, 8_000]);
  });

  it("fila vazia recua e volta ao mínimo no primeiro trabalho", async () => {
    const relogios: (number | null)[] = [null, null, null, 0, null];
    const claims: { id: string }[][] = [[], [{ id: "job-1" }], []];
    const relogio = vi.fn(async () => relogios.shift() ?? null);
    const claimar = vi.fn(async () => claims.shift() ?? []);
    const dormiu: number[] = [];
    const { deveParar, contar } = pararDepoisDe(7);

    await rodarLoopDaFila({
      relogio,
      claimar,
      aoClaimar: contar,
      soneca: sonecaDeMentira(dormiu),
      deveParar,
      intervalos: INTERVALOS,
      log: logSpy(),
    });

    expect(dormiu).toEqual([250, 2_000, 4_000, 8_000, 250, 2_000]);
    // O job foi despachado: a rodada que achou trabalho não dormiu nada.
    expect(claimar).toHaveBeenCalledTimes(3);
  });

  it("relógio que LANÇA faz o laço claimar mesmo assim, e loga", async () => {
    const claimar = vi.fn(async () => []);
    const log = logSpy();
    const { deveParar, contar } = pararDepoisDe(2);

    await rodarLoopDaFila({
      relogio: async () => {
        throw new Error("banco fora do ar");
      },
      claimar,
      aoClaimar: contar,
      soneca: sonecaDeMentira(),
      deveParar,
      intervalos: INTERVALOS,
      log,
    });

    // Rodada 1 claima sem relógio (boot); rodada 2 consulta, o relógio lança, e
    // o claim acontece assim mesmo — 2 claims, não 1.
    expect(claimar).toHaveBeenCalledTimes(2);
    expect(log.erros.map((e) => e.msg)).toContain("queue clock unavailable — claim continues at the short pace");
  });

  it("espera abortada pelo desligamento ENCERRA o laço em vez de rejeitar", async () => {
    const abortError = Object.assign(new Error("The operation was aborted"), { name: "AbortError" });

    await expect(
      rodarLoopDaFila({
        relogio: async () => null,
        claimar: async () => [],
        aoClaimar: () => undefined,
        soneca: sonecaDeMentira([], async () => {
          throw abortError;
        }),
        deveParar: () => false,
        intervalos: INTERVALOS,
        log: logSpy(),
      }),
    ).resolves.toBeUndefined();
  });

  it("caminho ocupado não paga o statement do relógio", async () => {
    const relogio = vi.fn(async () => null);
    let rodada = 0;
    const claimar = vi.fn(async () => (rodada++ === 0 ? [{ id: "job-1" }, { id: "job-2" }] : []));
    const despachados: { id: string }[] = [];
    const { deveParar, contar } = pararDepoisDe(2);

    await rodarLoopDaFila({
      relogio,
      claimar,
      aoClaimar: (jobs) => {
        despachados.push(...jobs);
        contar();
      },
      soneca: sonecaDeMentira(),
      deveParar,
      intervalos: INTERVALOS,
      log: logSpy(),
    });

    // 1ª rodada: nada de relógio (ultimaTrouxe começa true) e o claim traz 2.
    // 2ª rodada: ainda sem relógio, porque a anterior trouxe trabalho.
    expect(relogio).toHaveBeenCalledTimes(0);
    expect(claimar).toHaveBeenCalledTimes(2);
    expect(despachados.map((j) => j.id)).toEqual(["job-1", "job-2"]);
  });

  it("depois de uma rodada vazia o laço volta a consultar o relógio", async () => {
    // Fixar `ultimaTrouxe` em true (não recolher nunca) é a regressão mais fácil
    // de introduzir: o laço nunca voltaria ao modo ocioso e a issue reapareceria.
    const relogio = vi.fn(async () => null);
    const { deveParar, contar } = pararDepoisDe(3);

    await rodarLoopDaFila({
      relogio,
      claimar: async () => [],
      aoClaimar: contar,
      soneca: sonecaDeMentira(),
      deveParar,
      intervalos: INTERVALOS,
      log: logSpy(),
    });

    // 1ª rodada claima (ultimaTrouxe=true no boot) e volta vazia; da 2ª em
    // diante o relógio governa.
    expect(relogio).toHaveBeenCalledTimes(2);
  });
});
