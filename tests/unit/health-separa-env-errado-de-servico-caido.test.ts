import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const SECRET = "segredo-interno-de-teste-com-tamanho-suficiente";

function order(): NextRequest {
  return new NextRequest("https://crm.exemplo.com.br/api/v1/health");
}

function withEnv(redisUrl: string, redisToken: string) {
  vi.doMock("@/lib/env", () => ({
    env: {
      NEXT_PUBLIC_SUPABASE_URL: "https://projeto-do-cliente.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "chave-de-teste",
      UPSTASH_REDIS_REST_URL: redisUrl,
      UPSTASH_REDIS_REST_TOKEN: redisToken,
      INTERNAL_CRON_SECRET: SECRET,
      INTERNAL_SECRET: "",
    },
  }));
}

function addressesTried(spy: { mock: { calls: unknown[][] } }): string[] {
  return spy.mock.calls.map(([target]) => (target instanceof Request ? target.url : String(target)));
}

describe("GET /api/v1/health — the reason points to what needs to be done", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doUnmock("@/lib/env");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("⭐ `.env` with quotation marks left: the reason is the CONFIGURATION, and the service is not even searched for", async () => {

    withEnv('"https://fila-do-cliente.exemplo:80"', "token-de-teste");
    const { GET } = await import("@/app/api/v1/health/route");

    const spy = vi.spyOn(globalThis, "fetch");

    const { data } = await (await GET(order())).json();

    expect(data.checks.redis.reason).toBe("configuracao_invalida");
    expect(data.checks.redis.status).toBe("down");
    expect(
      addressesTried(spy).filter((u) => u.includes("fila-do-cliente.exemplo")),
      "houve ida à rede para um endereço malformado",
    ).toEqual([]);
  });

  it("⭐ WELL formed configuration and unobtainable service: the reason is once again reachable", async () => {
    withEnv("http://127.0.0.1:9", "token-de-teste");
    const { GET } = await import("@/app/api/v1/health/route");
    const spy = vi.spyOn(globalThis, "fetch");

    const { data } = await (await GET(order())).json();

    expect(
      addressesTried(spy).some((u) => u.includes("127.0.0.1:9")),
      "o spy não viu a ida à rede que a configuração válida faz",
    ).toBe(true);

    expect(data.checks.redis.status).toBe("down");
    expect(
      data.checks.redis.reason,
      "a configuração é válida — chamar isto de erro de configuração manda o operador editar um arquivo correto",
    ).not.toBe("configuracao_invalida");
    expect(data.checks.redis.reason).toBeTruthy();
  });

  it("the malformed address still doesn't appear for those who don't have the secret", async () => {
    withEnv('"https://fila-do-cliente.exemplo:80"', "token-de-teste");
    const { GET } = await import("@/app/api/v1/health/route");

    const body = JSON.stringify(await (await GET(order())).json());
    expect(body).not.toContain("fila-do-cliente.exemplo");
  });
});
