
import { ENDERECO_DE_TOKEN, lerRespostaDeToken, type LeituraDeToken } from "./oauth";
import type { AppDoGoogleConfigurado } from "./config";

const DEADLINE_MS = 10_000;

async function requestToken(body: URLSearchParams, now: Date): Promise<LeituraDeToken> {
  let response: Response;
  try {
    response = await fetch(ENDERECO_DE_TOKEN, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(DEADLINE_MS),
      cache: "no-store",
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { ok: false, motivo: "resposta_invalida", detalhe: `no response from Google: ${reason}`, status: null };
  }

  const refusalStatus = response.ok ? null : response.status;
  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    return {
      ok: false,
      motivo: "resposta_invalida",
      detalhe: `HTTP ${response.status} with unreadable body`,
      status: refusalStatus,
    };
  }

  return lerRespostaDeToken(raw, { agora: now, status: refusalStatus });
}

export async function trocarCodigoPorToken(
  app: AppDoGoogleConfigurado,
  code: string,
  options: { agora: Date },
): Promise<LeituraDeToken> {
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

export async function renovarToken(
  app: AppDoGoogleConfigurado,
  refreshToken: string,
  options: { agora: Date },
): Promise<LeituraDeToken> {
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
