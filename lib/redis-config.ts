/** A CONFIGURAÇÃO DO REDIS É CONFERIDA ANTES DE VIRAR CLIENTE. */

export type RedisConfigReason = "ok" | "nao_configurado" | "configuracao_invalida";

export type RedisConfigStatus = {
  ok: boolean;
  reason: RedisConfigReason;
};

/**
 * O valor tem de ser o valor PURO da variável — sem o que envolvia ele no
 * arquivo.
 */
function valorSemFormatacaoExtra(value: string): boolean {
  return (
    value === value.trim() &&
    !/[\r\n\t]/.test(value) &&
    !value.startsWith('"') &&
    !value.endsWith('"') &&
    !value.startsWith("'") &&
    !value.endsWith("'")
  );
}

export function validarConfigRedisRest(
  url: string | undefined,
  token: string | undefined,
): RedisConfigStatus {
  if (!url || !token) return { ok: false, reason: "nao_configurado" };

  if (!valorSemFormatacaoExtra(url) || !valorSemFormatacaoExtra(token)) {
    return { ok: false, reason: "configuracao_invalida" };
  }

  // O `.env` copiado com o nome da variável dentro do valor. Sem esta linha ele
  // passaria como token opaco — que é exatamente o que um token parece.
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
