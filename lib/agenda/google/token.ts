/** As duas chamadas de rede do OAuth do Google: trocar o código e renovar. */

import { ENDERECO_DE_TOKEN, lerRespostaDeToken, type LeituraDeToken } from "./oauth";
import type { AppDoGoogleConfigurado } from "./config";

/** Quanto esperamos pelo Google antes de desistir de uma chamada de token. */
const PRAZO_MS = 10_000;

async function pedirToken(corpo: URLSearchParams, agora: Date): Promise<LeituraDeToken> {
  let resposta: Response;
  try {
    resposta = await fetch(ENDERECO_DE_TOKEN, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: corpo.toString(),
      signal: AbortSignal.timeout(PRAZO_MS),
      cache: "no-store",
    });
  } catch (erro) {
    // Sem resposta do Google, nada foi decidido do lado de lá. Quem chama
    // classifica com `classificarErroDoGoogle`, que lê isso como transitório.
    const motivo = erro instanceof Error ? erro.message : String(erro);
    return { ok: false, motivo: "resposta_invalida", detalhe: `no response from Google: ${motivo}`, status: null };
  }

  // O corpo é lido MESMO em erro: é nele que vem `{"error":"invalid_grant"}`,
  // que é como o Google diz "o usuário revogou o acesso" — com HTTP 400, não …
  const statusDaRecusa = resposta.ok ? null : resposta.status;
  let bruto: unknown;
  try {
    bruto = await resposta.json();
  } catch {
    return {
      ok: false,
      motivo: "resposta_invalida",
      detalhe: `HTTP ${resposta.status} with unreadable body`,
      status: statusDaRecusa,
    };
  }

  return lerRespostaDeToken(bruto, { agora, status: statusDaRecusa });
}

/** Troca o `code` do consentimento pelo primeiro par de tokens. */
export async function trocarCodigoPorToken(
  app: AppDoGoogleConfigurado,
  code: string,
  opcoes: { agora: Date },
): Promise<LeituraDeToken> {
  return pedirToken(
    new URLSearchParams({
      code,
      client_id: app.clientId,
      client_secret: app.clientSecret,
      // O MESMO endereço do consentimento — o Google compara byte a byte, e é
      // por isso que ele tem uma fonte só (`config.ts`).
      redirect_uri: app.redirectUri,
      grant_type: "authorization_code",
    }),
    opcoes.agora,
  );
}

/** Renova o `access_token` com o `refresh_token`. */
export async function renovarToken(
  app: AppDoGoogleConfigurado,
  refreshToken: string,
  opcoes: { agora: Date },
): Promise<LeituraDeToken> {
  return pedirToken(
    new URLSearchParams({
      refresh_token: refreshToken,
      client_id: app.clientId,
      client_secret: app.clientSecret,
      grant_type: "refresh_token",
    }),
    opcoes.agora,
  );
}
