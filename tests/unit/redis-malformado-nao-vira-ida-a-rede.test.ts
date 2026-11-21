import { beforeEach, describe, expect, it, vi } from "vitest";

/** O `.env` com as aspas do arquivo dentro do valor. */
const URL_MALFORMADA = '"https://fila-do-cliente.exemplo:80"';
/** O mesmo endereço, bem formado. */
const URL_BOA = "https://fila-do-cliente.exemplo:80";
const TOKEN = "token-de-teste";

type Modulo = { nome: string; exercitar: () => Promise<unknown> };

const MODULOS: Array<[string, () => Promise<Modulo>]> = [
  [
    "lib/ai/dispatcher/rate-limit.ts",
    async () => {
      const m = await import("@/lib/ai/dispatcher/rate-limit");
      return {
        nome: "checkRateLimit",
        exercitar: () => m.checkRateLimit("teste-de-forma", 10, 60),
      };
    },
  ],
  [
    "lib/ai/rag/debounce.ts",
    async () => {
      const m = await import("@/lib/ai/rag/debounce");
      return {
        nome: "acquireDebounce",
        exercitar: () => m.acquireDebounce("org:agente:evento", 30),
      };
    },
  ],
];

function comRedis(url: string) {
  vi.doMock("@/lib/env", () => ({
    env: { UPSTASH_REDIS_REST_URL: url, UPSTASH_REDIS_REST_TOKEN: TOKEN },
  }));
}

describe("a forma do valor é conferida antes de virar cliente", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doUnmock("@/lib/env");
    vi.unstubAllGlobals();
  });

  it.each(MODULOS)("⭐ %s: valor malformado não chega ao fetch", async (_arquivo, carregar) => {
    comRedis(URL_MALFORMADA);
    const espiao = vi.fn(() => Promise.reject(new Error("fetch não deveria ter sido chamado")));
    vi.stubGlobal("fetch", espiao);

    const { exercitar } = await carregar();
    // O caminho tem de SEGUIR funcionando: cair para a memória, não lançar.
    await expect(exercitar()).resolves.toBeDefined();

    expect(
      espiao.mock.calls.length,
      "houve ida à rede com um endereço que o `new URL()` recusa",
    ).toBe(0);
  });

  it.each(MODULOS)("%s: valor BEM formado continua indo ao Redis", async (_arquivo, carregar) => {
    // CONTROLE POSITIVO. Sem ele, uma guarda que recusasse sempre passaria nos
    // casos acima e desligaria o Redis compartilhado de toda instalação.
    comRedis(URL_BOA);
    const espiao = vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify({ result: 1 }), { status: 200 })),
    );
    vi.stubGlobal("fetch", espiao);

    const { exercitar } = await carregar();
    await exercitar();

    expect(
      espiao.mock.calls.length,
      "o cliente parou de falar com o Redis mesmo com a configuração correta",
    ).toBeGreaterThan(0);
  });
});
