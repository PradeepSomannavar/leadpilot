import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { tagsDaEquipeDaOrg } from "@/lib/schemas/settings";

import { normalizarTags } from "./tag-normalizada";

export function ehContatoDaEquipe(
  tagsOfContact: readonly string[] | null | undefined,
  tagsOfTeam: readonly string[] | null | undefined,
): boolean {
  const ofTeam = new Set(normalizarTags(tagsOfTeam ?? []));
  if (ofTeam.size === 0) return false;
  return normalizarTags(tagsOfContact ?? []).some((tag) => ofTeam.has(tag));
}

/** Lê a lista da equipe da organização (servidor, service role). */
export async function lerTagsDaEquipe(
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
  return tagsDaEquipeDaOrg((data as { settings?: unknown }).settings);
}
