import { beforeEach, describe, expect, it, vi } from "vitest";

/** Redis que ACEITA leitura e RECUSA escrita — o estado MISCONF. */
const misconf = {
  get: vi.fn(async () => null),
  incr: vi.fn(async () => {
    throw new Error("MISCONF Redis is configured to save RDB snapshots, but ...");
  }),
  expire: vi.fn(async () => 1),
};

/** Redis inteiramente fora — as duas trilhas falham juntas. */
const morto = {
  get: vi.fn(async () => {
    throw new Error("fetch failed");
  }),
  incr: vi.fn(async () => {
    throw new Error("fetch failed");
  }),
  expire: vi.fn(async () => 1),
};

let atual: typeof misconf | typeof morto = misconf;

vi.mock("@upstash/redis", () => ({
  Redis: class {
    get = (...a: unknown[]) => atual.get(...(a as []));
    incr = (...a: unknown[]) => atual.incr(...(a as []));
    expire = (...a: unknown[]) => atual.expire(...(a as []));
  },
}));

vi.mock("@/lib/env", () => ({
  env: {
    UPSTASH_REDIS_REST_URL: "https://redis-de-teste.example",
    UPSTASH_REDIS_REST_TOKEN: "token-de-teste",
  },
}));

describe("peekRateLimit sob Redis que recusa escrita (MISCONF)", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("enxerga o contador que o incr foi obrigado a guardar na memória", async () => {
    atual = misconf;
    const { checkRateLimit, peekRateLimit } = await import("./rate-limit");

    // 3 tentativas falhadas: o `incr` estoura e cai para a memória.
    for (let i = 0; i < 3; i++) await checkRateLimit("auth:login:id:sonda", 5, 300);

    // Guarda de vacuidade: se o mock parar de simular o MISCONF, o `incr` não
    // teria falhado e o teste passaria medindo outra coisa.
    expect(misconf.incr, "o incr precisa ter sido tentado e recusado").toHaveBeenCalled();
    expect(misconf.get, "o get ainda não foi chamado neste ponto").not.toHaveBeenCalled();

    // ANTES do conserto: 0 — o `get` responde "chave ausente" e o peek acreditava
    // nele, com 3 na memória. É o que desligava o teto por conta.
    expect(await peekRateLimit("auth:login:id:sonda", 300)).toBe(3);
  });

  it("o teto por conta volta a barrar: 6ª tentativa bloqueada, não a enésima", async () => {
    atual = misconf;
    const { checkRateLimit, peekRateLimit } = await import("./rate-limit");
    const TETO = 5;

    // Reproduz o laço de `signInWithPassword`: consulta ANTES de chamar o
    // provedor, incrementa só quando a senha erra.
    const bloqueios: boolean[] = [];
    for (let i = 0; i < 10; i++) {
      bloqueios.push((await peekRateLimit("auth:login:id:vitima", 300)) >= TETO);
      await checkRateLimit("auth:login:id:vitima", TETO, 300);
    }

    expect(bloqueios).toEqual([false, false, false, false, false, true, true, true, true, true]);
  });

  it("CONTROLE: com o Redis inteiro fora o teto já funcionava — o buraco era o estado PARCIAL", async () => {
    atual = morto;
    const { checkRateLimit, peekRateLimit } = await import("./rate-limit");
    const TETO = 5;

    const bloqueios: boolean[] = [];
    for (let i = 0; i < 10; i++) {
      bloqueios.push((await peekRateLimit("auth:login:id:controle", 300)) >= TETO);
      await checkRateLimit("auth:login:id:controle", TETO, 300);
    }

    expect(bloqueios).toEqual([false, false, false, false, false, true, true, true, true, true]);
  });
});
