import type { LanguageModelUsage } from "ai";

/**
 * Num laço de ferramentas, o passo seguinte tem de ler do cache TUDO o que o
 * passo anterior deixou nele: o que ele leu mais o que ele escreveu.
 */
export function passoSeguinteLeuOCache(
  anterior: Pick<LanguageModelUsage, "inputTokenDetails">,
  seguinte: Pick<LanguageModelUsage, "inputTokenDetails">,
): { deixado: number; lido: number; ok: boolean } {
  const deixado = (anterior.inputTokenDetails.cacheReadTokens ?? 0) + (anterior.inputTokenDetails.cacheWriteTokens ?? 0);
  const lido = seguinte.inputTokenDetails.cacheReadTokens ?? 0;
  // Nada deixado é sonda cega, não aprovação: 0 ≥ 0 passaria sem cache nenhum.
  return { deixado, lido, ok: deixado > 0 && lido >= deixado };
}
