/**
 * O par token↔gclid: criado no clique da landing page, consumido quando a
 * mensagem do WhatsApp chega com o token no texto.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { createClickRef as criarClickRefNaTabela, type CreatedClickRef } from "../captura-de-clique";

import { readGoogleIdentifiers, type GoogleIdentifiers } from "./identificadores";
import { normalizeGoogleMetadata, type GoogleCampaignMetadata } from "./metadados-da-campanha";

export type { CreatedClickRef };

/** Cria o par token↔gclid. */
export async function createClickRef(
  admin: SupabaseClient,
  organizationId: string,
  click: string | GoogleIdentifiers,
  queryRaw: Record<string, string>,
): Promise<CreatedClickRef | null> {
  const ids = readGoogleIdentifiers(typeof click === "string" ? { gclid: click } : click);
  if (!ids) return null;
  return criarClickRefNaTabela(admin, "google_ads_click_refs", organizationId, {
    gclid: ids.gclid ?? null,
    gbraid: ids.gbraid ?? null,
    wbraid: ids.wbraid ?? null,
    query_raw: { ...normalizeGoogleMetadata(queryRaw), ...ids },
  });
}

export type MatchedClickRef = GoogleIdentifiers & {
  /** Só a projeção permitida do recibo; dados arbitrários antigos não atravessam. */
  queryRaw?: GoogleCampaignMetadata;
};

/**
 * Casa um token com um contato — a UPDATE condicional que garante que um
 * clique só é consumido UMA vez.
 */
export async function matchClickRef(
  admin: SupabaseClient,
  organizationId: string,
  token: string,
  contactId: string,
): Promise<MatchedClickRef | null> {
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
  const ids = readGoogleIdentifiers(
    Object.fromEntries(Object.entries(data).filter(([, v]) => v != null)),
  );
  if (!ids) return null;
  const queryRaw = normalizeGoogleMetadata(data.query_raw);
  return { ...ids, ...(Object.keys(queryRaw).length ? { queryRaw } : {}) };
}
