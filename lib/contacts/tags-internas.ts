import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { organizationInternalTags } from "@/lib/schemas/settings";

import { normalizeTags } from "./tag-normalizada";

export function isInternalContact(
  tagsOfContact: readonly string[] | null | undefined,
  tagsInternal: readonly string[] | null | undefined,
): boolean {
  const internal = new Set(normalizeTags(tagsInternal ?? []));
  if (internal.size === 0) return false;
  return normalizeTags(tagsOfContact ?? []).some((tag) => internal.has(tag));
}

export function internalContactSql(referenceOfContact: string): string {
  return `exists (
  select 1
    from organizations o
    cross join lateral jsonb_array_elements_text(
      case when jsonb_typeof(o.settings -> 'crm' -> 'internal_contact_tags') = 'array'
           then o.settings -> 'crm' -> 'internal_contact_tags'
           else '[]'::jsonb end
    ) as interna(valor)
    cross join lateral unnest(${referenceOfContact}.tags) as do_contato(etiqueta)
   where o.id = ${referenceOfContact}.organization_id
     and left(lower(btrim(interna.valor)), 40) <> ''
     and left(lower(btrim(do_contato.etiqueta)), 40) = left(lower(btrim(interna.valor)), 40)
)`;
}

/** Lê a lista de etiquetas internas da organização (servidor, service role). */
export async function readInternalTags(
  db: SupabaseClient,
  organizationId: string,
): Promise<string[]> {
  const { data, error } = await db
    .from("organizations")
    .select("settings")
    .eq("id", organizationId)
    .maybeSingle();

  if (error) {
    logger.warn("[tags-internas] leitura da lista falhou", {
      organization_id: organizationId,
      error: error.message,
    });
    return [];
  }
  if (!data) return [];
  return organizationInternalTags((data as { settings?: unknown }).settings);
}
