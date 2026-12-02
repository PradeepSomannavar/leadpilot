
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { lerCredencialDeLeitura } from "./credenciais-de-leitura";
import {
  lerHierarquiaDoAnuncio,
  type HierarquiaDoAnuncio,
} from "./meta/hierarquia-do-anuncio";


const AGE_MAXIMUM_MS = 7 * 24 * 60 * 60 * 1000;

const PLATFORM = "meta_ads";

interface RowOfCache {
  ad_name: string | null;
  adset_id: string | null;
  adset_name: string | null;
  campaign_id: string | null;
  campaign_name: string | null;
  fetched_at: string;
}

function ofRow(adId: string, row: RowOfCache): HierarquiaDoAnuncio {
  return {
    adId,
    adName: row.ad_name,
    adsetId: row.adset_id,
    adsetName: row.adset_name,
    campaignId: row.campaign_id,
    campaignName: row.campaign_name,
  };
}


export async function resolverHierarquiaDoContato(
  admin: SupabaseClient,
  organizationId: string,
  adId: string,
): Promise<HierarquiaDoAnuncio | null> {
  const { data, error } = await admin
    .from("ad_hierarchy_cache")
    .select("ad_name, adset_id, adset_name, campaign_id, campaign_name, fetched_at")
    .eq("organization_id", organizationId)
    .eq("platform", PLATFORM)
    .eq("ad_id", adId)
    .maybeSingle();



  if (error) {
    logger.error("[ads.hierarquia-do-contato] leitura do cache falhou", {
      organizationId,
      ad_id: adId,
      error: error.message.slice(0, 200),
    });
  }

  const saved = (data as RowOfCache | null) ?? null;
  if (saved) {
    const age = Date.now() - new Date(saved.fetched_at).getTime();
    if (age < AGE_MAXIMUM_MS) return ofRow(adId, saved);
  }

  const credential = await lerCredencialDeLeitura(admin, organizationId, PLATFORM);


  if (!credential.ok) return saved ? ofRow(adId, saved) : null;

  const reading = await lerHierarquiaDoAnuncio(credential.credencial.accessToken, adId);
  if (!reading.ok) {
    logger.warn("[ads.hierarquia-do-contato] releitura recusada", {
      organizationId,
      ad_id: adId,
      falha: reading.falha,
    });
    // Inclusive em `limite_de_chamadas`: cota é espera, não ausência. Gravar um
    // vazio aqui faria a ficha mentir para sempre sobre um anúncio que está no ar.
    return saved ? ofRow(adId, saved) : null;
  }

  const h = reading.dados;
  const { error: errorOfWrite } = await admin.from("ad_hierarchy_cache").upsert(
    {
      organization_id: organizationId,
      platform: PLATFORM,
      ad_id: adId,
      ad_name: h.adName,
      adset_id: h.adsetId,
      adset_name: h.adsetName,
      campaign_id: h.campaignId,
      campaign_name: h.campaignName,
      fetched_at: new Date().toISOString(),
    },
    { onConflict: "organization_id,platform,ad_id" },
  );



  if (errorOfWrite) {
    logger.error("[ads.hierarquia-do-contato] gravação do cache falhou", {
      organizationId,
      ad_id: adId,
      error: errorOfWrite.message.slice(0, 200),
    });
  }

  return h;
}
