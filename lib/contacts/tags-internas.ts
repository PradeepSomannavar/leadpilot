/** TAGS DE CONTATO INTERNO (#2353) — a régua de "este contato não é negócio". */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { tagsInternasDaOrg } from "@/lib/schemas/settings";

import { normalizarTags } from "./tag-normalizada";

/** O contato tem alguma etiqueta da lista interna? */
export function ehContatoInterno(
  tagsDoContato: readonly string[] | null | undefined,
  tagsInternas: readonly string[] | null | undefined,
): boolean {
  const internas = new Set(normalizarTags(tagsInternas ?? []));
  if (internas.size === 0) return false;
  return normalizarTags(tagsDoContato ?? []).some((tag) => internas.has(tag));
}

/**
 * A MESMA régua de `ehContatoInterno`, escrita em SQL — para os predicados que
 * decidem o envio ANTES de existir um contato em JS.
 */
export function sqlContatoInterno(referenciaDoContato: string): string {
  return `exists (
  select 1
    from organizations o
    cross join lateral jsonb_array_elements_text(
      case when jsonb_typeof(o.settings -> 'crm' -> 'internal_contact_tags') = 'array'
           then o.settings -> 'crm' -> 'internal_contact_tags'
           else '[]'::jsonb end
    ) as interna(valor)
    cross join lateral unnest(${referenciaDoContato}.tags) as do_contato(etiqueta)
   where o.id = ${referenciaDoContato}.organization_id
     and left(lower(btrim(interna.valor)), 40) <> ''
     and left(lower(btrim(do_contato.etiqueta)), 40) = left(lower(btrim(interna.valor)), 40)
)`;
}

/** Lê a lista de etiquetas internas da organização (servidor, service role). */
export async function lerTagsInternas(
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
  return tagsInternasDaOrg((data as { settings?: unknown }).settings);
}
