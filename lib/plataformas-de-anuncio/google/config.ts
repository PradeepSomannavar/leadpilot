/**
 * O app OAuth do Google Ads desta INSTALAÇÃO — e o único lugar que monta o
 * endereço de retorno.
 */

import type { ApiDeConversaoGoogle } from "../types";
import { env } from "@/lib/env";


export const CAMINHO_DO_CALLBACK = "/api/v1/plataformas-de-anuncio/google/callback";


export const VARIAVEIS_DO_GOOGLE_ADS = [
  "GOOGLE_ADS_DEVELOPER_TOKEN",
  "GOOGLE_ADS_OAUTH_CLIENT_ID",
  "GOOGLE_ADS_OAUTH_CLIENT_SECRET",
] as const;

export interface AppDoGoogleAdsConfigurado {
  clientId: string;
  clientSecret: string;
  developerToken: string;

  redirectUri: string;
}

function text(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}


export function enderecoDeRetorno(applicationUrl: string = env.NEXT_PUBLIC_APP_URL): string {
  const base = text(applicationUrl).replace(/\/+$/, "");
  return `${base}${CAMINHO_DO_CALLBACK}`;
}

/** A configuração em vigor, ou `null` quando a instalação não tem app OAuth de Ads. */
export function configuracaoDoGoogleAds(
  api: ApiDeConversaoGoogle = "google_ads",
): AppDoGoogleAdsConfigurado | null {
  const clientId = text(env.GOOGLE_ADS_OAUTH_CLIENT_ID);
  const clientSecret = text(env.GOOGLE_ADS_OAUTH_CLIENT_SECRET);
  const developerToken = text(env.GOOGLE_ADS_DEVELOPER_TOKEN);
  if (!clientId || !clientSecret || (api === "google_ads" && !developerToken)) return null;
  return { clientId, clientSecret, developerToken, redirectUri: enderecoDeRetorno() };
}


export function googleAdsEstaConfigurado(api: ApiDeConversaoGoogle = "google_ads"): boolean {
  return configuracaoDoGoogleAds(api) !== null;
}


export function faltaParaConectarOGoogleAds(api: ApiDeConversaoGoogle = "google_ads"): string[] {
  if (googleAdsEstaConfigurado(api)) return [];
  return VARIAVEIS_DO_GOOGLE_ADS.filter(
    (name) =>
      !(api === "data_manager" && name === "GOOGLE_ADS_DEVELOPER_TOKEN") && !text(env[name]),
  );
}
