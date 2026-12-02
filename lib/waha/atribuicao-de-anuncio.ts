import type { AtribuicaoDeAnuncio, Bruto } from "@/lib/leads/atribuicao-de-anuncio";
import { obj, str } from "@/lib/leads/atribuicao-de-anuncio";

export function extrairAtribuicaoWaha(messageRaw: unknown): AtribuicaoDeAnuncio | null {
  const m = obj(messageRaw);
  if (!m) return null;

  const candidates = [
    obj(m.extendedTextMessage)?.contextInfo,
    obj(m.imageMessage)?.contextInfo,
    obj(m.videoMessage)?.contextInfo,
    obj(m.conversation) ? null : m.contextInfo,
  ];
  const ad = candidates
    .map(obj)
    .map((contextInfo) => obj(contextInfo?.externalAdReply) ?? obj(contextInfo?.externalAdReplyInfo))
    .find((candidate): candidate is Bruto => candidate !== null);
  if (!ad) return null;

  const type = str(ad.sourceType) ?? str(ad.source_type);
  if (type && type !== "ad") return null;

  const sourceId = str(ad.ctwaClid) ?? str(ad.ctwa_clid);
  const adId = str(ad.sourceId) ?? str(ad.source_id);
  const titleLocal = str(ad.title);
  const sourceUrl = str(ad.sourceUrl);
  if (!sourceId && !adId && !titleLocal && !sourceUrl) return null;

  return {
    plataforma: "meta_ads",
    sourceId,
    adId,
    titulo: titleLocal,
    corpo: str(ad.body),
    sourceUrl,
    miniatura: str(ad.thumbnailUrl) ?? str(ad.thumbnail_url),
    bruto: ad,
  };
}
