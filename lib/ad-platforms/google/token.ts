/** As duas chamadas de rede do OAuth do Google Ads: trocar o código e renovar. */

import { TOKEN_URL, readTokenResponse, type TokenRead } from "./oauth";
import type { ConfiguredGoogleAdsApp } from "./config";

const DEADLINE_MS = 10_000;

async function requestToken(body: URLSearchParams, now: Date): Promise<TokenRead> {
  let response: Response;
  try {
    response = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(DEADLINE_MS),
      cache: "no-store",
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { ok: false, motivo: "resposta_invalida", detalhe: `no response from Google: ${reason}` };
  }

  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    return {
      ok: false,
      motivo: "resposta_invalida",
      detalhe: `HTTP ${response.status} with unreadable body`,
    };
  }

  return readTokenResponse(raw, { agora: now });
}

/** Troca o `code` do consentimento pelo primeiro par de tokens. */
export async function exchangeCodeForToken(
  app: ConfiguredGoogleAdsApp,
  code: string,
  options: { agora: Date },
): Promise<TokenRead> {
  return requestToken(
    new URLSearchParams({
      code,
      client_id: app.clientId,
      client_secret: app.clientSecret,
      redirect_uri: app.redirectUri,
      grant_type: "authorization_code",
    }),
    options.agora,
  );
}

/** Renova o `access_token` com o `refresh_token`. */
export async function refreshToken(
  app: ConfiguredGoogleAdsApp,
  refreshToken: string,
  options: { agora: Date },
): Promise<TokenRead> {
  return requestToken(
    new URLSearchParams({
      refresh_token: refreshToken,
      client_id: app.clientId,
      client_secret: app.clientSecret,
      grant_type: "refresh_token",
    }),
    options.agora,
  );
}
