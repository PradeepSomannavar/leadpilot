
import { transporteMeta } from "./meta/conversions";
import { transporteGoogle } from "./google/conversions";
import type { PlataformaDeAnuncio, TransporteDeConversao } from "./types";

const TRANSPORTS: Record<PlataformaDeAnuncio, TransporteDeConversao | null> = {
  meta_ads: transporteMeta,
  google_ads: transporteGoogle,
};


export function transporteDe(
  platform: PlataformaDeAnuncio,
): TransporteDeConversao | null {
  return TRANSPORTS[platform] ?? null;
}


export function ehPlataformaConhecida(value: unknown): value is PlataformaDeAnuncio {
  return typeof value === "string" && value in TRANSPORTS;
}


export const PLATAFORMAS = Object.keys(TRANSPORTS) as PlataformaDeAnuncio[];
