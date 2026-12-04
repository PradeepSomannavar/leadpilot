import { beforeEach, describe, expect, it, vi } from "vitest";


const URL_MALFORMADA = '"https://fila-do-cliente.exemplo:80"';

const URL_BOA = "https://fila-do-cliente.exemplo:80";
const TOKEN = "token-de-teste";

type Module = { nome: string; exercitar: () => Promise<unknown> };

const MODULES: Array<[string, () => Promise<Module>]> = [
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

function withRedis(url: string) {
  vi.doMock("@/lib/env", () => ({
    env: { UPSTASH_REDIS_REST_URL: url, UPSTASH_REDIS_REST_TOKEN: TOKEN },
  }));
}

describe("the form of value is checked before becoming a customer", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doUnmock("@/lib/env");
    vi.unstubAllGlobals();
  });

  it.each(MODULES)("⭐ %s: malformed value does not reach the fetch", async (file, load) => {
    withRedis(URL_MALFORMADA);
    const spy = vi.fn(() => Promise.reject(new Error("fetch não deveria ter sido chamado")));
    vi.stubGlobal("fetch", spy);

    const { exercitar } = await load();

    await expect(exercitar()).resolves.toBeDefined();

    expect(
      spy.mock.calls.length,
      "houve ida à rede com um endereço que o `new URL()` recusa",
    ).toBe(0);
  });

  it.each(MODULES)("%s: WELL-formed value keeps going to Redis", async (file, load) => {


    withRedis(URL_BOA);
    const spy = vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify({ result: 1 }), { status: 200 })),
    );
    vi.stubGlobal("fetch", spy);

    const { exercitar } = await load();
    await exercitar();

    expect(
      spy.mock.calls.length,
      "o cliente parou de falar com o Redis mesmo com a configuração correta",
    ).toBeGreaterThan(0);
  });
});
