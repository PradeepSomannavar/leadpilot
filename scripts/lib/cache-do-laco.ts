import type { LanguageModelUsage } from "ai";





export function passoSeguinteLeuOCache(
  previous: Pick<LanguageModelUsage, "inputTokenDetails">,
  next: Pick<LanguageModelUsage, "inputTokenDetails">,
): { deixado: number; lido: number; ok: boolean } {
  const left = (previous.inputTokenDetails.cacheReadTokens ?? 0) + (previous.inputTokenDetails.cacheWriteTokens ?? 0);
  const read = next.inputTokenDetails.cacheReadTokens ?? 0;

  return { deixado: left, lido: read, ok: left > 0 && read >= left };
}
