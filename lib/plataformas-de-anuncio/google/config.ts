/**
 * O app OAuth do Google Ads desta INSTALAÇÃO — e o único lugar que monta o
 * endereço de retorno.
 */

import type { ApiDeConversaoGoogle } from "../types";
import { env } from "@/lib/env";

/** O caminho da rota de callback. Tem de estar registrado no console do Google. */
export const CAMINHO_DO_CALLBACK = "/api/v1/plataformas-de-anuncio/google/callback";

/** Os nomes das variáveis, para a tela poder dizer exatamente o que falta. */
export const VARIAVEIS_DO_GOOGLE_ADS = [
  "GOOGLE_ADS_DEVELOPER_TOKEN",
  "GOOGLE_ADS_OAUTH_CLIENT_ID",
  "GOOGLE_ADS_OAUTH_CLIENT_SECRET",
] as const;

export interface AppDoGoogleAdsConfigurado {
  clientId: string;
  clientSecret: string;
  developerToken: string;
  /** Absoluto, e idêntico nos dois lados do fluxo — ver `lib/agenda/google/config.ts`. */
  redirectUri: string;
}

function texto(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/** Mesma regra de `enderecoDeRetorno` da Agenda: sem barra dupla, sem barra final. */
export function enderecoDeRetorno(urlDaAplicacao: string = env.NEXT_PUBLIC_APP_URL): string {
  const base = texto(urlDaAplicacao).replace(/\/+$/, "");
  return `${base}${CAMINHO_DO_CALLBACK}`;
}

/** A configuração em vigor, ou `null` quando a instalação não tem app OAuth de Ads. */
export function configuracaoDoGoogleAds(
  api: ApiDeConversaoGoogle = "google_ads",
): AppDoGoogleAdsConfigurado | null {
  const clientId = texto(env.GOOGLE_ADS_OAUTH_CLIENT_ID);
  const clientSecret = texto(env.GOOGLE_ADS_OAUTH_CLIENT_SECRET);
  const developerToken = texto(env.GOOGLE_ADS_DEVELOPER_TOKEN);
  if (!clientId || !clientSecret || (api === "google_ads" && !developerToken)) return null;
  return { clientId, clientSecret, developerToken, redirectUri: enderecoDeRetorno() };
}

/** Conectar o Google Ads está disponível nesta instalação? */
export function googleAdsEstaConfigurado(api: ApiDeConversaoGoogle = "google_ads"): boolean {
  return configuracaoDoGoogleAds(api) !== null;
}

/** O que falta, pelo nome — para a tela dizer em vez de só desabilitar o botão. */
export function faltaParaConectarOGoogleAds(api: ApiDeConversaoGoogle = "google_ads"): string[] {
  if (googleAdsEstaConfigurado(api)) return [];
  return VARIAVEIS_DO_GOOGLE_ADS.filter(
    (nome) =>
      !(api === "data_manager" && nome === "GOOGLE_ADS_DEVELOPER_TOKEN") && !texto(env[nome]),
  );
}
