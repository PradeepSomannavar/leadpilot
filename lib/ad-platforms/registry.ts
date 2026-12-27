
import { metaTransport } from "./meta/conversions";
import { googleTransport } from "./google/conversions";
import type { AdPlatform, ConversionTransport } from "./types";

const TRANSPORTS: Record<AdPlatform, ConversionTransport | null> = {
  meta_ads: metaTransport,
  google_ads: googleTransport,
};


export function transportFor(
  platform: AdPlatform,
): ConversionTransport | null {
  return TRANSPORTS[platform] ?? null;
}


export function isKnownPlatform(value: unknown): value is AdPlatform {
  return typeof value === "string" && value in TRANSPORTS;
}


export const PLATFORMS = Object.keys(TRANSPORTS) as AdPlatform[];
