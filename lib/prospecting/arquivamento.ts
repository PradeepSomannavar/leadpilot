import type { CampaignConfig } from "./schema";

export const CHAVE_ARQUIVADA = "arquivada_em";

export function arquivadaEm(config: unknown): string | null {
  if (config === null || typeof config !== "object") return null;
  const value = (config as Record<string, unknown>)[CHAVE_ARQUIVADA];
  return typeof value === "string" && value !== "" ? value : null;
}

export function estaArquivada(campaign: { config: unknown }): boolean {
  return arquivadaEm(campaign.config) !== null;
}

export function campanhasVisiveis<T extends { config: unknown }>(
  campaigns: readonly T[],
  seeArchivedItems: boolean,
): T[] {
  return campaigns.filter((c) => estaArquivada(c) === seeArchivedItems);
}

export function semMarcadorDeArquivamento(config: CampaignConfig): CampaignConfig {
  return { ...config, [CHAVE_ARQUIVADA]: undefined };
}
