
export type RedisConfigReason = "ok" | "nao_configurado" | "configuracao_invalida";

export type RedisConfigStatus = {
  ok: boolean;
  reason: RedisConfigReason;
};

function valueWithoutFormattingExtra(value: string): boolean {
  return (
    value === value.trim() &&
    !/[\r\n\t]/.test(value) &&
    !value.startsWith('"') &&
    !value.endsWith('"') &&
    !value.startsWith("'") &&
    !value.endsWith("'")
  );
}

export function validateRedisRestConfig(
  url: string | undefined,
  token: string | undefined,
): RedisConfigStatus {
  if (!url || !token) return { ok: false, reason: "nao_configurado" };

  if (!valueWithoutFormattingExtra(url) || !valueWithoutFormattingExtra(token)) {
    return { ok: false, reason: "configuracao_invalida" };
  }

  if (token.startsWith("UPSTASH_REDIS_REST_TOKEN=") || url.startsWith("UPSTASH_REDIS_REST_URL=")) {
    return { ok: false, reason: "configuracao_invalida" };
  }

  try {
    const parsed = new URL(url);
    if (!parsed.hostname || !["http:", "https:"].includes(parsed.protocol)) {
      return { ok: false, reason: "configuracao_invalida" };
    }
  } catch {
    return { ok: false, reason: "configuracao_invalida" };
  }

  return { ok: true, reason: "ok" };
}
