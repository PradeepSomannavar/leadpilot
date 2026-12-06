
import { z } from "zod";
import type { OfflineConversion, ConversionCredential, SendResult } from "../types";
import { googleAdsConfig } from "./config";
import { refreshToken } from "./token";
import { hashedPhone } from "./telefone";

const BASE = "https://datamanager.googleapis.com/v1";
const text = z.string().min(1);
const receipt = z.object({ requestId: text });
const diagnostic = z.object({
  requestStatusPerDestination: z.array(
    z.object({
      requestStatus: z.string(),
      destination: z.object({
        operatingAccount: z.object({ accountId: text }),
        productDestinationId: text,
      }),
      errorInfo: z
        .object({ errorCounts: z.array(z.object({ reason: z.string() })).optional() })
        .optional(),
      warningInfo: z.object({ warningCounts: z.array(z.unknown()).optional() }).optional(),
    }),
  ),
});

export function buildEvent(credential: ConversionCredential, conversion: OfflineConversion) {
  const google = credential.google!;
  const account = (id: string) => ({ accountType: "GOOGLE_ADS", accountId: id.replace(/\D/g, "") });
  const click =
    conversion.identificadoresGoogle ??
    (conversion.cliqueDeOrigem ? { gclid: conversion.cliqueDeOrigem } : null);
  const phone = google.enviarTelefone ? hashedPhone(conversion.telefone) : null;
  return {
    destinations: [
      {
        operatingAccount: account(google.customerId),
        ...(google.loginCustomerId ? { loginAccount: account(google.loginCustomerId) } : {}),
        productDestinationId: google.conversionActionId,
      },
    ],
    ...(phone ? { encoding: "HEX" } : {}),
    events: [
      {
        transactionId: conversion.eventoId,
        eventTimestamp: conversion.ocorridoEm.toISOString(),
        eventSource: "MESSAGE",
        ...(click ? { adIdentifiers: click } : {}),
        ...(phone ? { userData: { userIdentifiers: [{ phoneNumber: phone }] } } : {}),
        ...(conversion.valorCentavos !== null
          ? {
              conversionValue: conversion.valorCentavos / 100,
              currency: conversion.moeda.toUpperCase(),
            }
          : {}),
      },
    ],
    // Não inventa consentimento. O telefone só vai quando a organização ligou
    // `google_send_hashed_phone` (0436) — e sempre criptografado, nunca em claro.
  };
}

function errorHttp(status: number): SendResult {
  if (status === 429 || status >= 500)
    return {
      tipo: "transitorio",
      detalhe: `Google temporarily unavailable (HTTP ${status}).`,
    };
  return {
    tipo: "permanente",
    detalhe: `Google refused the operation (HTTP ${status}). Check the Data Manager API in the Google Cloud project, the authorization and the conversion account/action.`,
  };
}

async function call(
  credential: ConversionCredential,
  path: string,
  body?: unknown,
): Promise<{ ok: true; corpo: unknown } | { ok: false; resultado: SendResult }> {
  const app = googleAdsConfig("data_manager");
  if (!app || !credential.google)
    return {
      ok: false,
      resultado: {
        tipo: "permanente",
        detalhe: "Set up Google's OAuth app on this installation.",
      },
    };
  const token = await refreshToken(app, credential.google.refreshToken, { agora: new Date() });
  if (!token.ok)
    return {
      ok: false,
      resultado: {
        tipo: token.motivo === "resposta_invalida" ? "transitorio" : "permanente",
        detalhe:
          "Couldn't renew the Google authorization. Try again or reconnect the account.",
      },
    };
  try {
    const response = await fetch(`${BASE}/${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        authorization: `Bearer ${token.token.access_token}`,
        "content-type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    if (!response.ok) return { ok: false, resultado: errorHttp(response.status) };
    return { ok: true, corpo: await response.json() };
  } catch {
    return {
      ok: false,
      resultado: {
        tipo: "transitorio",
        detalhe:
          "No readable response from Google. A new attempt will be made with the same sale identifier.",
      },
    };
  }
}

export async function sendToDataManager(
  credential: ConversionCredential,
  conversion: OfflineConversion,
): Promise<SendResult> {
  const response = await call(credential, "events:ingest", buildEvent(credential, conversion));
  if (!response.ok) return response.resultado;
  const read = receipt.safeParse(response.corpo);
  if (!read.success)
    return {
      tipo: "transitorio",
      detalhe: "Google didn't return the receipt. The sending hasn't been confirmed yet.",
    };
  return {
    tipo: "processando",
    protocolo: read.data.requestId,
    detalhe: "Google received the request and is still processing the conversion.",
  };
}

export async function queryDataManager(
  credential: ConversionCredential,
  protocol: string,
): Promise<SendResult> {
  const response = await call(
    credential,
    `requestStatus:retrieve?${new URLSearchParams({ requestId: protocol })}`,
  );
  if (!response.ok) return response.resultado;
  const read = diagnostic.safeParse(response.corpo);
  if (!read.success || read.data.requestStatusPerDestination.length !== 1) {
    return {
      tipo: "transitorio",
      detalhe: "Google hasn't returned a recognized diagnosis for this conversion yet.",
    };
  }
  const status = read.data.requestStatusPerDestination[0]!;
  if (
    status.destination.operatingAccount.accountId !==
      credential.google?.customerId.replace(/\D/g, "") ||
    status.destination.productDestinationId !== credential.google.conversionActionId
  ) {
    return {
      tipo: "permanente",
      detalhe:
        "The connection changed account or action since the sending. Restore the original destination to look up the receipt; the sale wasn't resent.",
    };
  }
  if (status.requestStatus === "SUCCESS") {
    const notices = status.warningInfo?.warningCounts?.length ?? 0;
    return {
      tipo: "ok",
      detalhe: `Processing completed by Google${notices ? " with warnings; see the account's diagnostics" : ""}. Attribution should be checked in the ads manager.`,
    };
  }
  if (status.requestStatus === "FAILED" || status.requestStatus === "PARTIAL_SUCCESS") {

    const codes = status.errorInfo?.errorCounts
      ?.map((e) => e.reason)
      .filter((c) => /^[A-Z_]+$/.test(c))
      .join(", ")
      .slice(0, 300);
    return {
      tipo: "permanente",
      rejeicaoConfirmada: true,
      detalhe: `Google finished processing with a rejection: ${codes || status.requestStatus}. See the account's diagnostics.`,
    };
  }
  return {
    tipo: "processando",
    protocolo: protocol,
    detalhe: "Waiting for Google to finish processing.",
  };
}
