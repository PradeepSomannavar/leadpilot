import { describe, expect, it } from "vitest";

import { validateRedisRestConfig } from "./redis-config";

const url = "https://example.upstash.io";
const token = "AXY-test-token";

describe("Redis REST configuration", () => {
  it("Accepts plain URL and token", () => {
    expect(validateRedisRestConfig(url, token)).toEqual({ ok: true, reason: "ok" });
  });

  it("Accepts self-host kit container addresses with port and no TLS", () => {
    expect(validateRedisRestConfig("http://srh:80", token)).toEqual({ ok: true, reason: "ok" });
  });

  it("Distinguishes unconfigured from misconfigured", () => {
    expect(validateRedisRestConfig(undefined, undefined)).toEqual({
      ok: false,
      reason: "nao_configurado",
    });
  });

  it.each([
    ["aspas do .env sobrando na URL", '"https://example.upstash.io"', token],
    ["aspas do .env sobrando no token", url, '"AXY-test-token"'],
    ["aspas simples no token", url, "'AXY-test-token'"],
    ["quebra de linha do heredoc no token", url, "\nAXY-test-token"],
    ["espaço nas pontas do token", url, " AXY-test-token "],
    ["a linha inteira do .env colada no token", url, "UPSTASH_REDIS_REST_TOKEN=AXY-test-token"],
    ["a linha inteira do .env colada na URL", "UPSTASH_REDIS_REST_URL=https://x.io", token],
    ["endereço sem esquema", "example.upstash.io", token],
    ["esquema que não é HTTP", "redis://example.upstash.io", token],
    ["texto que não é endereço", "not-a-url", token],
  ])("Rejects: %s", (_name, badUrl, badToken) => {
    expect(validateRedisRestConfig(badUrl, badToken)).toEqual({
      ok: false,
      reason: "configuracao_invalida",
    });
  });
});
