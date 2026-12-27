import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { organizationTeamTags } from "@/lib/schemas/settings";

import { normalizeTags } from "./tag-normalizada";

export function isTeamContact(
  tagsOfContact: readonly string[] | null | undefined,
  tagsOfTeam: readonly string[] | null | undefined,
): boolean {
  const ofTeam = new Set(normalizeTags(tagsOfTeam ?? []));
  if (ofTeam.size === 0) return false;
  return normalizeTags(tagsOfContact ?? []).some((tag) => ofTeam.has(tag));
}

/** Lê a lista da equipe da organização (servidor, service role). */
export async function readTeamTags(
  db: SupabaseClient,
  organizationId: string,
): Promise<string[]> {
  const { data, error } = await db
    .from("organizations")
    .select("settings")
    .eq("id", organizationId)
    .maybeSingle();

  if (error) {
    logger.warn("[tags-da-equipe] leitura da lista falhou", {
      organization_id: organizationId,
      error: error.message,
    });
    return [];
  }
  if (!data) return [];
  return organizationTeamTags((data as { settings?: unknown }).settings);
}
