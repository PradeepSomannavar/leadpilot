/** O consentimento e o token do Google Ads — a parte pura. */

import type { ApiDeConversaoGoogle } from "../types";

export const ESCOPO_DATA_MANAGER = "https://www.googleapis.com/auth/datamanager";

export const ESCOPO_OBRIGATORIO = "https://www.googleapis.com/auth/adwords";

export const ENDERECO_DE_CONSENTIMENTO = "https://accounts.google.com/o/oauth2/v2/auth";
export const ENDERECO_DE_TOKEN = "https://oauth2.googleapis.com/token";


export const FOLGA_DE_RENOVACAO_MS = 60_000;

export interface AppDoGoogleAds {
  clientId: string;
  redirectUri: string;
}

/** A URL para onde mandamos o admin da organização autorizar a conta de Ads. */
export function montarUrlDeConsentimento(
  app: AppDoGoogleAds,
  options: {
    state: string;
    api?: ApiDeConversaoGoogle;

    incluirGoogleAds?: boolean;
  },
): string {
  const clientId = app.clientId?.trim();
  const redirectUri = app.redirectUri?.trim();
  if (!clientId)
    throw new Error(
      "GOOGLE_ADS_OAUTH_CLIENT_ID missing: there's no OAuth app to ask for consent",
    );
  if (!redirectUri)
    throw new Error("redirect_uri missing: Google requires the registered return address");
  if (!options.state?.trim())
    throw new Error("state missing: without it the return from Google can't be verified");

  const parameters = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope:
      options.api === "data_manager"
        ? options.incluirGoogleAds
          ? `${ESCOPO_DATA_MANAGER} ${ESCOPO_OBRIGATORIO}`
          : ESCOPO_DATA_MANAGER
        : ESCOPO_OBRIGATORIO,
    // Sem `offline` não vem refresh_token nenhum; sem `consent` ele some na

    access_type: "offline",
    prompt: "consent",
    state: options.state,
  });

  return `${ENDERECO_DE_CONSENTIMENTO}?${parameters.toString()}`;
}

export interface TokenDoGoogleAds {
  access_token: string;
  /** `null` quando a resposta não trouxe — ver `fundirTokens`. */
  refresh_token: string | null;
  token_type: string;
  /** Instante absoluto, ISO-8601. Nunca o `expires_in` relativo. */
  expira_em: string;
}

export type MotivoDeTokenIlegivel = "resposta_invalida" | "erro_do_google" | "sem_access_token";

export type LeituraDeToken =
  | { ok: true; token: TokenDoGoogleAds }
  | { ok: false; motivo: MotivoDeTokenIlegivel; detalhe: string };

function text(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/** Lê a resposta do endpoint de token — mesma disciplina do irmão: nunca lança. */
export function lerRespostaDeToken(raw: unknown, options: { agora: Date }): LeituraDeToken {
  if (typeof raw !== "object" || raw === null) {
    return {
      ok: false,
      motivo: "resposta_invalida",
      detalhe: `response isn't an object: ${typeof raw}`,
    };
  }
  const r = raw as Record<string, unknown>;

  const error = text(r.error);
  if (error) {
    const description = text(r.error_description);
    return {
      ok: false,
      motivo: "erro_do_google",
      detalhe: description ? `${error}: ${description}` : error,
    };
  }

  const accessToken = text(r.access_token);
  if (!accessToken) {
    return { ok: false, motivo: "sem_access_token", detalhe: "response without `access_token`" };
  }

  const expiresInRaw =
    typeof r.expires_in === "string" ? Number(r.expires_in.trim()) : r.expires_in;
  const expiresIn =
    typeof expiresInRaw === "number" && Number.isFinite(expiresInRaw) ? expiresInRaw : null;
  const expiresAt =
    expiresIn === null
      ? new Date(options.agora.getTime())
      : new Date(options.agora.getTime() + expiresIn * 1000);

  return {
    ok: true,
    token: {
      access_token: accessToken,
      refresh_token: text(r.refresh_token),
      token_type: text(r.token_type) ?? "Bearer",
      expira_em: expiresAt.toISOString(),
    },
  };
}

/**
 * Escreve o token novo por cima do velho SEM perder o `refresh_token` — mesma
 * armadilha 2 do irmão da Agenda.
 */
export function fundirTokens(
  current: TokenDoGoogleAds | null | undefined,
  newValue: TokenDoGoogleAds,
): TokenDoGoogleAds {
  return {
    access_token: newValue.access_token,
    refresh_token: newValue.refresh_token ?? current?.refresh_token ?? null,
    token_type: newValue.token_type || current?.token_type || "Bearer",
    expira_em: newValue.expira_em,
  };
}
