/** O degrau de preço do Claude Haiku 5.5 — a ÚNICA definição no código (#4123). */
import { normalizarModeloId } from "@/lib/ai/modelo-id";

/** Acima disto (> 100.000, não ≥) a chamada inteira do Haiku 5.5 custa 5×. */
export const LIMITE_DE_ENTRADA_EM_TOKENS = 100_000;

/** Dado da issue #4123 / tabela da Anthropic: 5× acima do limite. */
export const MULTIPLICADOR_ACIMA_DE_100K = 5;

/** Id canônico do catálogo, sem prefixo de provedor. */
const FAMILIA_HAIKU_55 = "claude-haiku-5-5";

/** Sufixo de data do vendor (`claude-haiku-5-5-20260101`) — o mesmo tolerado pela tabela de preço. */
const SUFIXO_DE_DATA = /^claude-haiku-5-5-\d{8}$/;

/**
 * O modelo é da família Haiku 5.5? Compara pelo id NORMALIZADO — as três
 * grafias que chegam (`claude-haiku-5-5`, `claude-haiku-5.5` …
 */
export function ehHaiku55(model: string): boolean {
  // `:free` é outra linha do catálogo (preço 0): não é a família paga.
  if (model.split(":").slice(1).includes("free")) return false;
  return normalizarModeloId(model).some((candidato) => {
    const nome = (candidato.includes("/")
      ? candidato.slice(candidato.indexOf("/") + 1)
      : candidato
    ).replace(/\./g, "-");
    return nome === FAMILIA_HAIKU_55 || SUFIXO_DE_DATA.test(nome);
  });
}

/**
 * O fator a aplicar no custo da chamada: 5 acima de 100k de entrada num Haiku
 * 5.5; 1 em tudo o mais (o comportamento de antes).
 */
export function multiplicadorDoDegrau(model: string, inputTokens: number | undefined): number {
  if (!model) return 1;
  if (!Number.isFinite(inputTokens ?? 0) || (inputTokens ?? 0) <= LIMITE_DE_ENTRADA_EM_TOKENS) {
    return 1;
  }
  return ehHaiku55(model) ? MULTIPLICADOR_ACIMA_DE_100K : 1;
}
