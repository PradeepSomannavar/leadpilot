import type { CampaignConfig } from "./schema";

/** ARQUIVAR UMA CAMPANHA (#4359) — o marcador e a régua da lista. */
export const CHAVE_ARQUIVADA = "arquivada_em";

/** Quando esta campanha foi arquivada, ou `null` se ela está na lista. */
export function arquivadaEm(config: unknown): string | null {
  if (config === null || typeof config !== "object") return null;
  const valor = (config as Record<string, unknown>)[CHAVE_ARQUIVADA];
  return typeof valor === "string" && valor !== "" ? valor : null;
}

/** A campanha está arquivada? (config nula — busca que nunca iniciou — não está.) */
export function estaArquivada(campanha: { config: unknown }): boolean {
  return arquivadaEm(campanha.config) !== null;
}

/**
 * O que a lista mostra: as campanhas na lista principal, ou as arquivadas quando o
 * filtro está ligado.
 */
export function campanhasVisiveis<T extends { config: unknown }>(
  campanhas: readonly T[],
  verArquivadas: boolean,
): T[] {
  return campanhas.filter((c) => estaArquivada(c) === verArquivadas);
}

/** A configuração sem o marcador. O marcador é do servidor, nunca da pessoa: */
export function semMarcadorDeArquivamento(config: CampaignConfig): CampaignConfig {
  return { ...config, [CHAVE_ARQUIVADA]: undefined };
}
