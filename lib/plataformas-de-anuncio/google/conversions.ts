/** O transporte de conversões do Google Ads. */
import { z } from "zod";
import { identificadorParaUpload } from "./identificadores";
import { enviarDataManager, consultarDataManager } from "./data-manager";
import { logger } from "@/lib/logger";
import { configuracaoDoGoogleAds } from "./config";
import { renovarToken } from "./token";
import { telefoneCriptografado } from "./telefone";
import { VERSAO_DA_API_DO_GOOGLE_ADS } from "./versao-da-api";
import type {
  ConversaoOffline,
  CredencialDeConversao,
  ResultadoDeEnvio,
  TransporteDeConversao,
} from "../types";

const ENDERECO_BASE = "https://googleads.googleapis.com";

const TIME_LIMIT_MS = 10_000;

/** Só dígitos — a tela pode receber com hífen (é como o Google Ads exibe), a API não aceita. */
function onlyDigits(v: string): string {
  return v.replace(/\D/g, "");
}

/**
 * `yyyy-MM-dd HH:mm:ss+00:00` — o formato exato que a API exige, em UTC.
 * `Date` já guarda o instante absoluto; só falta escrever no formato certo.
 */
function formatDateOfConversion(when: Date): string {
  const p = (n: number, size = 2) => String(n).padStart(size, "0");
  return (
    `${when.getUTCFullYear()}-${p(when.getUTCMonth() + 1)}-${p(when.getUTCDate())} ` +
    `${p(when.getUTCHours())}:${p(when.getUTCMinutes())}:${p(when.getUTCSeconds())}+00:00`
  );
}

interface GoogleError {
  code?: number;
  status?: string;
  message?: string;
}

function readError(raw: unknown): GoogleError {
  if (typeof raw !== "object" || raw === null) return {};
  const r = raw as Record<string, unknown>;
  const error = r.error;
  if (typeof error !== "object" || error === null) return {};
  const e = error as Record<string, unknown>;
  return {
    code: typeof e.code === "number" ? e.code : undefined,
    status: typeof e.status === "string" ? e.status : undefined,
    message: typeof e.message === "string" ? e.message : undefined,
  };
}

/**
 * O corpo do erro, lido como o Google o manda — ou um motivo que alguém
 * consegue ler quando ele NÃO vem em JSON.
 */
function readBodyOfError(status: number, text: string): GoogleError {
  try {
    return readError(JSON.parse(text));
  } catch {
    const hint =
      status === 404
        ? ` — address not found; API version ${VERSAO_DA_API_DO_GOOGLE_ADS} may have been deactivated by Google`
        : "";
    return { message: `Google responded HTTP ${status} without the expected error format${hint}` };
  }
}

/**
 * `RESOURCE_EXHAUSTED` (cota) e `UNAVAILABLE` (instabilidade do lado do
 * Google) se resolvem sozinhos — o mesmo raciocínio do 613 da Meta.
 */
function classifyError(status: number, body: GoogleError): ResultadoDeEnvio {
  if (status >= 500) {
    return { tipo: "transitorio", detalhe: `${status}: ${body.message ?? "server error"}` };
  }
  if (body.status === "RESOURCE_EXHAUSTED" || body.status === "UNAVAILABLE" || status === 429) {
    return { tipo: "transitorio", detalhe: `${body.status ?? status}: ${body.message ?? ""}` };
  }
  return { tipo: "permanente", detalhe: body.message ?? `HTTP ${status} without a readable body` };
}

const responseUpload = z.object({
  partialFailureError: z
    .object({
      code: z.number().optional(),
      details: z
        .array(
          z
            .object({
              errors: z.array(z.object({ errorCode: z.record(z.string(), z.string()) })).optional(),
            })
            .passthrough(),
        )
        .optional(),
    })
    .optional(),
  results: z.array(z.object({ conversionAction: z.string().min(1).optional() })).optional(),
});

export function lerResultadoDoUpload(raw: unknown): ResultadoDeEnvio {
  const read = responseUpload.safeParse(raw);
  if (!read.success)
    return {
      tipo: "transitorio",
      detalhe: "Google returned an invalid response; sending not confirmed.",
    };
  const error = read.data.partialFailureError;
  if (error && (error.code || error.details?.length)) {
    const codes =
      error.details?.flatMap((d) => d.errors ?? []).flatMap((e) => Object.values(e.errorCode)) ?? [];
    const transient = codes.some((c) =>
      [
        "INTERNAL_ERROR",
        "RESOURCE_EXHAUSTED",
        "RESOURCE_TEMPORARILY_EXHAUSTED",
        "UNAVAILABLE",
      ].includes(c),
    );
    const reason = codes
      .filter((c) => /^[A-Z_]+$/.test(c))
      .join(", ")
      .slice(0, 300);
    return {
      tipo: transient ? "transitorio" : "permanente",
      detalhe: `Google rejected the conversion: ${reason || "see the account's diagnostics"}.`,
    };
  }
  if (read.data.results?.length !== 1 || !read.data.results[0]?.conversionAction)
    return { tipo: "transitorio", detalhe: "Google didn't confirm the conversion's result." };
  return { tipo: "ok" };
}

async function send(
  credential: CredencialDeConversao,
  conversion: ConversaoOffline,
): Promise<ResultadoDeEnvio> {
  if (credential.google?.api === "data_manager") return enviarDataManager(credential, conversion);
  const google = credential.google;
  if (!google) {
    // Inalcançável em uso normal: `credenciais.ts` só monta este campo para
    // `google_ads`, e o registry só chama este transporte para essa …
    return { tipo: "permanente", detalhe: "credential without Google Ads data" };
  }

  const app = configuracaoDoGoogleAds();
  if (!app) {
    return {
      tipo: "permanente",
      detalhe: "installation without GOOGLE_ADS_OAUTH_CLIENT_ID/SECRET or GOOGLE_ADS_DEVELOPER_TOKEN",
    };
  }

  const renewal = await renovarToken(app, google.refreshToken, { agora: new Date() });
  if (!renewal.ok) {
    // `invalid_grant` é o refresh token revogado — a organização precisa
    // reconectar pela tela.
    return { tipo: "permanente", detalhe: `token renewal failed: ${renewal.detalhe}` };
  }

  const customerId = onlyDigits(google.customerId);
  // Opt-in da organização (0436): o telefone vai criptografado, nunca em claro.
  const phone = google.enviarTelefone ? telefoneCriptografado(conversion.telefone) : null;
  const body = {
    conversions: [
      {
        ...(conversion.identificadoresGoogle || conversion.cliqueDeOrigem
          ? identificadorParaUpload(
              conversion.identificadoresGoogle ?? { gclid: conversion.cliqueDeOrigem },
            )
          : {}),
        ...(phone ? { userIdentifiers: [{ hashedPhoneNumber: phone }] } : {}),
        conversionAction: `customers/${customerId}/conversionActions/${google.conversionActionId}`,
        conversionDateTime: formatDateOfConversion(conversion.ocorridoEm),
        ...(conversion.valorCentavos !== null
          ? {
              conversionValue: conversion.valorCentavos / 100,
              currencyCode: conversion.moeda.toUpperCase(),
            }
          : {}),
        // Dedup do lado do Google — mesmo papel do `event_id` da Meta.
        orderId: conversion.eventoId,
      },
    ],
    partialFailure: true,
  };

  const url = `${ENDERECO_BASE}/${VERSAO_DA_API_DO_GOOGLE_ADS}/customers/${customerId}:uploadClickConversions`;

  const headers: Record<string, string> = {
    "content-type": "application/json",
    authorization: `Bearer ${renewal.token.access_token}`,
    "developer-token": app.developerToken,
  };
  if (google.loginCustomerId) headers["login-customer-id"] = onlyDigits(google.loginCustomerId);

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIME_LIMIT_MS),
    });
  } catch (error) {
    return {
      tipo: "transitorio",
      detalhe: error instanceof Error ? error.message : "network failure",
    };
  }

  if (response.ok) {
    return lerResultadoDoUpload(await response.json().catch(() => null));
  }

  const text = await response.text().catch(() => "");
  const bodyError = readBodyOfError(response.status, text);

  logger.warn("[conversoes.google] envio recusado", {
    status: response.status,
    googleStatus: bodyError.status,
    leadId: conversion.leadId,
  });

  return classifyError(response.status, bodyError);
}

export const transporteGoogle: TransporteDeConversao = {
  plataforma: "google_ads",
  enviar: send,
  consultar: consultarDataManager,
};

/** Exportados para o teste vigiar as regras sem falar com a rede. */
export const INTERNOS = {
  formatarDataDeConversao: formatDateOfConversion,
  classificaErro: classifyError,
  lerCorpoDeErro: readBodyOfError,
  soDigitos: onlyDigits,
} as const;
