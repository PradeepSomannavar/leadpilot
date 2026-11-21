/**
 * TAGS DE CONTATO DA EQUIPE (#3534) — a régua de "quem é da equipe, mas
 * continua sendo atendido".
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { tagsDaEquipeDaOrg } from "@/lib/schemas/settings";

import { normalizarTags } from "./tag-normalizada";

/** O contato tem alguma etiqueta da lista da equipe? */
export function ehContatoDaEquipe(
  tagsDoContato: readonly string[] | null | undefined,
  tagsDaEquipe: readonly string[] | null | undefined,
): boolean {
  const daEquipe = new Set(normalizarTags(tagsDaEquipe ?? []));
  if (daEquipe.size === 0) return false;
  return normalizarTags(tagsDoContato ?? []).some((tag) => daEquipe.has(tag));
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
