
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

export type AdPlatform = "meta_ads" | "google_ads";


export const CAMPAIGN_METADATA_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_adset",
  "utm_ad",
  "utm_term",
  "utm_content",
  "utm_placement",
  "google_campaign_id",
  "google_adgroup_id",
  "google_ad_id",
  "google_customer_id",
] as const;

export interface AdAttribution {
  plataforma: AdPlatform;

  sourceId: string | null;

  adId: string | null;

  titulo: string | null;
  corpo: string | null;
  sourceUrl: string | null;

  miniatura?: string | null;

  metadadosDaCampanha?: Partial<Record<(typeof CAMPAIGN_METADATA_KEYS)[number], string>>;

  bruto: Record<string, unknown>;

  identidadeDoNavegador?: {
    fbc: string | null;
    fbp: string | null;
  };
}

export type Bruto = Record<string, unknown>;
export const obj = (v: unknown): Bruto | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Bruto) : null;
export const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" ? v : null;


export function safeUrl(v: unknown): string | null {
  const s = str(v);
  if (!s) return null;
  try {
    return new URL(s).protocol === "https:" ? s : null;
  } catch {
    return null;
  }
}


export interface MessageAd {
  titulo: string | null;
  texto: string | null;
  ad_id: string | null;

  url?: string | null;

  miniatura?: string | null;
}


export function adMetadata(assignment: AdAttribution | null): {
  anuncio?: MessageAd;
} {
  if (!assignment) return {};
  const ad: MessageAd = {
    titulo: assignment.titulo,
    texto: assignment.corpo,
    ad_id: assignment.adId,
  };


  if (!ad.titulo && !ad.texto && !ad.ad_id) return {};
  const url = safeUrl(assignment.sourceUrl);
  const thumbnail = safeUrl(assignment.miniatura);
  if (url) ad.url = url;
  if (thumbnail) ad.miniatura = thumbnail;
  return { anuncio: ad };
}


export function readMessageAd(v: unknown): MessageAd | null {
  const a = obj(v);
  if (!a) return null;
  const ad = { titulo: str(a.titulo), texto: str(a.texto), ad_id: str(a.ad_id) };
  if (!ad.titulo && !ad.texto && !ad.ad_id) return null;
  return { ...ad, url: safeUrl(a.url), miniatura: safeUrl(a.miniatura) };
}


export function sameAd(a: MessageAd, b: MessageAd): boolean {
  if (a.ad_id && b.ad_id && a.ad_id === b.ad_id) return true;
  const equal = (x: string | null, y: string | null) => (x?.trim() || null) === (y?.trim() || null);
  return equal(a.titulo, b.titulo) && equal(a.texto, b.texto);
}


export interface ContactAd extends MessageAd {

  capturado_em: string | null;
}


export function readContactAd(sourceMetadata: unknown): ContactAd | null {
  const m = obj(sourceMetadata);
  if (!m || !str(m.ad_platform)) return null;
  const title = str(m.ad_title);
  const text = str(m.ad_body);
  const ad_id = str(m.ad_id);
  const url = safeUrl(m.ad_source_url);
  if (!title && !text && !ad_id && !url) return null;
  const raw = obj(m.ad_raw);
  const thumbnail =
    safeUrl(m.ad_thumbnail_url) ?? safeUrl(raw?.thumbnail_url) ?? safeUrl(raw?.thumbnailUrl);
  return { titulo: title, texto: text, ad_id, url, miniatura: thumbnail, capturado_em: str(m.ad_captured_at) };
}


export function attributionMetadata(assignment: AdAttribution): Record<string, unknown> {
  return {


    ...(assignment.plataforma === "google_ads" && assignment.metadadosDaCampanha
      ? Object.fromEntries(CAMPAIGN_METADATA_KEYS.map((key) => [key, null]))
      : {}),
    ...assignment.metadadosDaCampanha,


    ...(assignment.plataforma === "google_ads"
      ? { ad_click_source: null, fbc: null, fbp: null }
      : {}),
    ad_platform: assignment.plataforma,
    ad_source_id: assignment.sourceId,

    ...(assignment.plataforma === "meta_ads" && assignment.identidadeDoNavegador
      ? {
          ad_click_source: "site",
          ...(assignment.identidadeDoNavegador.fbc
            ? { fbc: assignment.identidadeDoNavegador.fbc }
            : {}),
          ...(assignment.identidadeDoNavegador.fbp
            ? { fbp: assignment.identidadeDoNavegador.fbp }
            : {}),
        }
      : {}),
    ad_id: assignment.adId,
    ad_title: assignment.titulo,
    ad_body: assignment.corpo,
    ad_source_url: assignment.sourceUrl,
    ad_thumbnail_url: assignment.miniatura ?? null,
    ad_raw: assignment.bruto,
    ad_captured_at: new Date().toISOString(),
  };
}


export async function stampContactAttribution(
  admin: SupabaseClient,
  organizationId: string,
  contactId: string,
  assignment: AdAttribution,
): Promise<void> {
  const { error } = await admin.rpc(
    "fn_estampar_atribuicao_de_anuncio" as never,
    {
      p_org: organizationId,
      p_contact: contactId,
      p_platform: assignment.plataforma,
      p_metadata: attributionMetadata(assignment),
    } as never,
  );

  if (error) {


    logger.error("[atribuicao-de-anuncio] falha ao estampar contato", {
      contact_id: contactId,
      plataforma: assignment.plataforma,
      detail: error.message.slice(0, 200),
    });
  }
}
