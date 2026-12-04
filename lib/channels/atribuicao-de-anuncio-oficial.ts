import type { AtribuicaoDeAnuncio, Bruto } from "@/lib/leads/atribuicao-de-anuncio";
import { obj, str } from "@/lib/leads/atribuicao-de-anuncio";

export function extractMetaAttribution(referral: unknown): AtribuicaoDeAnuncio | null {
  const r = obj(referral);
  if (!r) return null;
  const typeLocal = str(r.source_type) ?? str(r.sourceType);
  if (typeLocal && typeLocal !== "ad") return null;

  const sourceId = str(r.ctwa_clid) ?? str(r.ctwaClid);
  const adId = str(r.source_id) ?? str(r.sourceId);
  const title = str(r.headline);
  const sourceUrl = str(r.source_url) ?? str(r.sourceUrl);
  if (!sourceId && !adId && !title && !sourceUrl) return null;

  return {
    plataforma: "meta_ads",
    sourceId,
    adId,
    titulo: title,
    corpo: str(r.body),
    sourceUrl,
    miniatura: str(r.thumbnail_url) ?? str(r.image_url),
    bruto: r,
  };
}
