/**
 * O par token↔gclid: criado no clique da landing page, consumido quando a
 * mensagem do WhatsApp chega com o token no texto.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { criarClickRef as criarClickRefNaTabela, type ClickRefCriado } from "../captura-de-clique";

import { lerIdentificadoresGoogle, type IdentificadoresGoogle } from "./identificadores";
import { normalizarMetadadosGoogle, type MetadadosDaCampanhaGoogle } from "./metadados-da-campanha";

export type { ClickRefCriado };

/** Cria o par token↔gclid. */
export async function criarClickRef(
  admin: SupabaseClient,
  organizationId: string,
  clique: string | IdentificadoresGoogle,
  queryRaw: Record<string, string>,
): Promise<ClickRefCriado | null> {
  const ids = lerIdentificadoresGoogle(typeof clique === "string" ? { gclid: clique } : clique);
  if (!ids) return null;
  return criarClickRefNaTabela(admin, "google_ads_click_refs", organizationId, {
    gclid: ids.gclid ?? null,
    gbraid: ids.gbraid ?? null,
    wbraid: ids.wbraid ?? null,
    query_raw: { ...normalizarMetadadosGoogle(queryRaw), ...ids },
  });
}

export type ClickRefCasado = IdentificadoresGoogle & {
  /** Só a projeção permitida do recibo; dados arbitrários antigos não atravessam. */
  queryRaw?: MetadadosDaCampanhaGoogle;
};

/**
 * Casa um token com um contato — a UPDATE condicional que garante que um
 * clique só é consumido UMA vez.
 */
export async function casarClickRef(
  admin: SupabaseClient,
  organizationId: string,
  token: string,
  contactId: string,
): Promise<ClickRefCasado | null> {
  const { data, error } = await admin
    .from("google_ads_click_refs")
    .update({ matched_at: new Date().toISOString(), contact_id: contactId })
    .eq("organization_id", organizationId)
    .eq("token", token)
    .is("matched_at", null)
    .select("gclid, gbraid, wbraid, query_raw")
    .maybeSingle();

  if (error) {
    logger.error("[google-ads.captura-de-clique] update de match falhou", {
      organizationId,
      codigo: error.code,
      detalhe: error.message,
    });
    return null;
  }
  if (!data) return null;
  const ids = lerIdentificadoresGoogle(
    Object.fromEntries(Object.entries(data).filter(([, v]) => v != null)),
  );
  if (!ids) return null;
  const queryRaw = normalizarMetadadosGoogle(data.query_raw);
  return { ...ids, ...(Object.keys(queryRaw).length ? { queryRaw } : {}) };
}
