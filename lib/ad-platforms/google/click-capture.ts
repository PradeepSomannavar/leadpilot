import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { createClickRef as criarClickRefNaTabela, type CreatedClickRef } from "../click-capture";

import { readGoogleIdentifiers, type GoogleIdentifiers } from "./identifiers";
import { normalizeGoogleMetadata, type GoogleCampaignMetadata } from "./campaign-metadata";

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
  queryRaw?: GoogleCampaignMetadata;
};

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
