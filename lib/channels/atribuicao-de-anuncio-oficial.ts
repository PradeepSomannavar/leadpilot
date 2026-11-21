/** Extrator de atribuição de anúncio do webhook da API oficial. */
import type { AtribuicaoDeAnuncio, Bruto } from "@/lib/leads/atribuicao-de-anuncio";
import { obj, str } from "@/lib/leads/atribuicao-de-anuncio";

/**
 * O objeto `referral` do webhook oficial da Meta (Cloud API, ou um BSP que
 * repassa o payload original).
 */
export function extrairAtribuicaoMeta(referral: unknown): AtribuicaoDeAnuncio | null {
  const r = obj(referral);
  if (!r) return null;
  const tipo = str(r.source_type) ?? str(r.sourceType);
  if (tipo && tipo !== "ad") return null;

  const sourceId = str(r.ctwa_clid) ?? str(r.ctwaClid);
  // O id do anúncio, SEMPRE, e não só quando o clique falta. Enquanto ele era
  // apenas o degrau de baixo do `??` acima, o payload que trazia os dois — o …
  const adId = str(r.source_id) ?? str(r.sourceId);
  const titulo = str(r.headline);
  const sourceUrl = str(r.source_url) ?? str(r.sourceUrl);
  // Sem NENHUM campo que identifique o anúncio, não há o que atribuir — um
  // `referral` vazio (ou só com `body`) não distingue "veio de anúncio" de …
  if (!sourceId && !adId && !titulo && !sourceUrl) return null;

  return {
    plataforma: "meta_ads",
    sourceId,
    adId,
    titulo,
    corpo: str(r.body),
    sourceUrl,
    miniatura: str(r.thumbnail_url) ?? str(r.image_url),
    bruto: r,
  };
}
