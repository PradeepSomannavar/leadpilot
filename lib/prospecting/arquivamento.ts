import type { CampaignConfig } from "./schema";

export const ARCHIVED_KEY = "arquivada_em";

export function archivedAt(config: unknown): string | null {
  if (config === null || typeof config !== "object") return null;
  const value = (config as Record<string, unknown>)[ARCHIVED_KEY];
  return typeof value === "string" && value !== "" ? value : null;
}

export function isArchived(campaign: { config: unknown }): boolean {
  return archivedAt(campaign.config) !== null;
}

export function visibleCampaigns<T extends { config: unknown }>(
  campaigns: readonly T[],
  seeArchivedItems: boolean,
): T[] {
  return campaigns.filter((c) => isArchived(c) === seeArchivedItems);
}

export function withoutArchiveMarker(config: CampaignConfig): CampaignConfig {
  return { ...config, [ARCHIVED_KEY]: undefined };
}
