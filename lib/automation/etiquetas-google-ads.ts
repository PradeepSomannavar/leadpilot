import {
  CHAVES_DE_METADADOS_GOOGLE,
  normalizarMetadadosGoogle,
} from "@/lib/plataformas-de-anuncio/google/metadados-da-campanha";


export const CAMPOS_DE_ETIQUETA_GOOGLE_ADS = [
  "campaign", "adgroup", "ad", "keyword", "account",
] as const;

export type CampoDeEtiquetaGoogleAds = (typeof CAMPOS_DE_ETIQUETA_GOOGLE_ADS)[number];

export const ROTULOS_DE_ETIQUETA_GOOGLE_ADS: Record<CampoDeEtiquetaGoogleAds, string> = {
  campaign: "Campaign", adgroup: "Ad group", ad: "Ad", keyword: "Keyword", account: "Google Ads account",
};

const DIMENSIONS = {
  campaign: { nome: "utm_campaign", id: "google_campaign_id", rotulo: "campanha" },
  adgroup: { nome: "utm_adset", id: "google_adgroup_id", rotulo: "grupo" },
  ad: { nome: "utm_ad", reserva: "utm_content", id: "google_ad_id", rotulo: "anúncio" },
  keyword: { nome: "utm_term", rotulo: "palavra-chave" },
  account: { id: "google_customer_id", rotulo: "conta" },
} as const;

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}


export function etiquetasGoogleAds(context: Record<string, unknown>, fields: unknown): string[] {
  if (!Array.isArray(fields) || fields.length === 0) return [];
  const lead = object(context.lead);
  const metadata = object(lead?.source_metadata);
  if (!metadata || (lead?.source !== "google_ads" && metadata.ad_platform !== "google_ads")) return [];

  const data = normalizarMetadadosGoogle(Object.fromEntries(
    CHAVES_DE_METADADOS_GOOGLE.map((key) => [key, metadata[key]]),
  ));
  const result: string[] = [];
  for (const field of CAMPOS_DE_ETIQUETA_GOOGLE_ADS) {
    if (!fields.includes(field)) continue;
    const dimension = DIMENSIONS[field];
    const name = ("nome" in dimension ? data[dimension.nome] : undefined)
      ?? ("reserva" in dimension ? data[dimension.reserva] : undefined);
    const id = "id" in dimension ? data[dimension.id] : undefined;
    const prefix = `Google Ads · ${dimension.rotulo}: `;
    const value = name && id && name !== id ? `${name} [${id}]` : (name ?? id);
    if (!value) continue;

    const tag = prefix + value;


    if (tag.length <= 60) result.push(tag);
    else if (id && (prefix + id).length <= 60) result.push(prefix + id);
  }
  return result;
}
