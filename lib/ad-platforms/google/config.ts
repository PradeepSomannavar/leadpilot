
import type { GoogleConversionApi } from "../types";
import { env } from "@/lib/env";


export const CALLBACK_PATH = "/api/v1/plataformas-de-anuncio/google/callback";


export const GOOGLE_ADS_VARIABLES = [
  "GOOGLE_ADS_DEVELOPER_TOKEN",
  "GOOGLE_ADS_OAUTH_CLIENT_ID",
  "GOOGLE_ADS_OAUTH_CLIENT_SECRET",
] as const;

export interface ConfiguredGoogleAdsApp {
  clientId: string;
  clientSecret: string;
  developerToken: string;

  redirectUri: string;
}

function text(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}


export function returnUrl(applicationUrl: string = env.NEXT_PUBLIC_APP_URL): string {
  const base = text(applicationUrl).replace(/\/+$/, "");
  return `${base}${CALLBACK_PATH}`;
}

export function googleAdsConfig(
  api: GoogleConversionApi = "google_ads",
): ConfiguredGoogleAdsApp | null {
  const clientId = text(env.GOOGLE_ADS_OAUTH_CLIENT_ID);
  const clientSecret = text(env.GOOGLE_ADS_OAUTH_CLIENT_SECRET);
  const developerToken = text(env.GOOGLE_ADS_DEVELOPER_TOKEN);
  if (!clientId || !clientSecret || (api === "google_ads" && !developerToken)) return null;
  return { clientId, clientSecret, developerToken, redirectUri: returnUrl() };
}


export function isGoogleAdsConfigured(api: GoogleConversionApi = "google_ads"): boolean {
  return googleAdsConfig(api) !== null;
}


export function missingGoogleAdsConnectionRequirements(api: GoogleConversionApi = "google_ads"): string[] {
  if (isGoogleAdsConfigured(api)) return [];
  return GOOGLE_ADS_VARIABLES.filter(
    (name) =>
      !(api === "data_manager" && name === "GOOGLE_ADS_DEVELOPER_TOKEN") && !text(env[name]),
  );
}
