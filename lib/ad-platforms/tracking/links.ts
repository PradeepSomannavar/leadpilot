import { logger } from "@/lib/logger";
import { messageWithRef, linkUtms, type TrackableLink, type LinkMetrics } from "./contrato";
export type { TrackableLink } from "./contrato";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClickRef } from "../captura-de-clique";
import { readGoogleIdentifiers } from "../google/identificadores";
import { normalizeGoogleMetadata } from "../google/metadados-da-campanha";
import { textWithoutRef, whatsAppUrl } from "../pagina-de-captura";

export async function listLinks(admin: SupabaseClient, org: string): Promise<TrackableLink[]> {
  const { data, error } = await admin
    .from("ad_tracking_links")
    .select("id,organization_id,name,whatsapp_e164,message_template,use_case,utm,enabled")
    .eq("organization_id", org)
    .order("created_at", { ascending: false });
  if (error) throw new Error("Couldn't read the links.");
  return (data ?? []) as TrackableLink[];
}
export async function linkMetrics(admin: SupabaseClient, org: string): Promise<LinkMetrics[]> {
  const { data, error } = await admin.rpc("fn_metricas_links_rastreaveis", { p_org: org });
  if (error) throw new Error("Couldn't read the links' metrics.");
  return (data ?? []) as LinkMetrics[];
}

export async function linkDestination(
  admin: SupabaseClient,
  link: TrackableLink,
  search: URLSearchParams,
): Promise<string> {
  const ids = readGoogleIdentifiers(Object.fromEntries(search.entries()));
  const utm = linkUtms(link, search);
  const fields = ids
    ? {
        gclid: ids.gclid ?? null,
        gbraid: ids.gbraid ?? null,
        wbraid: ids.wbraid ?? null,
        query_raw: {


          ...normalizeGoogleMetadata({ ...link.utm, ...Object.fromEntries(search.entries()) }),
          ...ids,
        },
      }
    : { utm, query_raw: utm };
  let ref = null;
  try {
    ref = await createClickRef(
      admin,
      ids ? "google_ads_click_refs" : "meta_ads_click_refs",
      link.organization_id,
      { ...fields, tracking_link_id: link.id },
    );
  } catch {
    logger.error("[rastreio] captura indisponível", {
      organizationId: link.organization_id,
      linkId: link.id,
    });
  }
  return whatsAppUrl(
    link.whatsapp_e164,
    ref
      ? messageWithRef(link.message_template).replaceAll("{token}", ref.token)
      : textWithoutRef(messageWithRef(link.message_template)),
  );
}
