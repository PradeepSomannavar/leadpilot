/** O transporte de conversões da plataforma de anúncios da Meta. */
import { createHash } from "node:crypto";

import { VERSAO_PADRAO_DA_GRAPH } from "@/lib/graph-version";
import { logger } from "@/lib/logger";

import { baseDaGraphDeAnuncio } from "./graph-base";
import type {
  ConversaoOffline,
  CredencialDeConversao,
  ResultadoDeEnvio,
  TransporteDeConversao,
} from "../types";

/**
 * Fixada no código, e não em env nova (item 9 do DoD pede env em dois lugares e
 * este eixo não deve herdar a variável do canal de mensagem — são credenciais e …
 */
const VERSION_OF_API = VERSAO_PADRAO_DA_GRAPH;

/** O teto da plataforma. Evento mais velho que isto é recusado. */
const AGE_MAXIMUM_MS = 7 * 24 * 60 * 60 * 1000;

const TIME_LIMIT_MS = 10_000;

/** SHA-256 hex do valor normalizado, como a plataforma exige para dado pessoal. */
function hash(value: string): string {
  return createHash("sha256").update(value.trim().toLowerCase()).digest("hex");
}

/**
 * Um 4xx pode ser das duas naturezas, e a diferença decide retry vs. avisar o
 * humano. O código 190 (e a família 102/463) é token — humano.
 */
function classifica4xx(code: number | null, message: string): ResultadoDeEnvio {
  if (code === 613 || code === 80004) {
    return { tipo: "transitorio", detalhe: `limite de chamadas (${code}): ${message}` };
  }
  return { tipo: "permanente", detalhe: message };
}

async function send(
  credential: CredencialDeConversao,
  conversion: ConversaoOffline,
): Promise<ResultadoDeEnvio> {
  // Dois formatos e só dois: a compra, que exige valor (regra 1), e o evento de
  // ETAPA, que sai com o nome padrão escolhido na regra e sem valor — o negócio …
  const isPurchase = conversion.evento === "Purchase";
  const nameInWire = isPurchase ? "Purchase" : conversion.eventoNaPlataforma?.trim();
  if (isPurchase ? conversion.valorCentavos === null : !nameInWire)
    return {
      tipo: "permanente",
      detalhe: "This transport accepts purchases with an amount or stage events with Meta's name.",
    };
  const ageMs = Date.now() - conversion.ocorridoEm.getTime();
  if (ageMs > AGE_MAXIMUM_MS) {
    const days = Math.floor(ageMs / (24 * 60 * 60 * 1000));
    return {
      tipo: "permanente",
      detalhe:
        `event ${days} days old — the platform refuses anything over 7. The sale closed on ${conversion.ocorridoEm.toISOString()} and can no longer be reported.`,
    };
  }

  // Com clique: anúncio clique-para-WhatsApp, `business_messaging` + `ctwa_clid`.
  // Sem clique:
  const withClick = conversion.cliqueDeOrigem.trim() !== "";
  // Até aqui valia o que o cabeçalho deste arquivo ainda registrava:
  const identityOfBrowser = conversion.identidadeDoNavegador ?? null;
  const hasIdentityOfGoal = Boolean(identityOfBrowser?.fbc || identityOfBrowser?.fbp);
  if (!withClick && !hasIdentityOfGoal && !conversion.telefone) {
    return {
      tipo: "permanente",
      detalhe:
        "Without the ad click and without a phone on the contact, Meta has no way to recognize the customer.",
    };
  }

  const userDate: Record<string, unknown> = withClick ? { ctwa_clid: conversion.cliqueDeOrigem } : {};
  // O lead que chegou por FORMULÁRIO trouxe o clique da landing page, e a
  // identidade dele não é `ctwa_clid`:
  if (!withClick && identityOfBrowser) {
    const { fbc, fbp } = identityOfBrowser;
    if (fbc) userDate.fbc = fbc;
    if (fbp) userDate.fbp = fbp;
  }
  // A Meta cobra UM dos dois apenas quando a origem é `business_messaging` +
  // canal `whatsapp`.
  if (withClick) {
    const pageId = credential.meta?.pageId ?? null;
    const wabaId = credential.meta?.whatsappBusinessAccountId ?? null;
    if (pageId) userDate.page_id = pageId;
    else if (wabaId) userDate.whatsapp_business_account_id = wabaId;
    else
      logger.warn("[conversoes.meta] sem page_id nem whatsapp_business_account_id", {
        leadId: conversion.leadId,
        organizationId: conversion.organizationId,
        motivo: "identidade_ausente_em_settings_conversions",
      });
  }

  // Array de propósito: o formato aceita múltiplos valores por campo, e mandar
  // string crua onde ele espera lista é aceito com aviso e ignorado no match.
  if (conversion.telefone) userDate.ph = [hash(conversion.telefone)];

  const customDate: Record<string, unknown> = {};
  if (isPurchase && conversion.valorCentavos !== null) {
    customDate.value = conversion.valorCentavos / 100;
    customDate.currency = conversion.moeda.toUpperCase();
  }

  const body: Record<string, unknown> = {
    data: [
      {
        event_name: nameInWire,
        // Segundos, não milissegundos. Em ms o evento cai a ~55 mil anos no
        // futuro, e a resposta é 200 — some sem erro.
        event_time: Math.floor(conversion.ocorridoEm.getTime() / 1000),
        event_id: conversion.eventoId,
        ...(withClick
          ? { action_source: "business_messaging", messaging_channel: "whatsapp" }
          : { action_source: "system_generated" }),
        user_data: userDate,
        ...(Object.keys(customDate).length > 0 ? { custom_data: customDate } : {}),
      },
    ],
  };
  if (credential.testEventCode) body.test_event_code = credential.testEventCode;

  const url =
    `${baseDaGraphDeAnuncio()}/${encodeURIComponent(credential.datasetId)}/events`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        // No header, nunca na query string: token em URL vaz(a) para log de
        // proxy e para o Sentry junto do breadcrumb da request.
        authorization: `Bearer ${credential.accessToken}`,
      },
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
    const body: unknown = await response.json().catch(() => null);
    if (
      body &&
      typeof body === "object" &&
      "events_received" in body &&
      body.events_received === 1
    ) {
      return { tipo: "ok" };
    }
    return { tipo: "transitorio", detalhe: "The platform didn't confirm receipt of the event." };
  }

  const text = await response.text().catch(() => "");
  let code: number | null = null;
  let message = text.slice(0, 400);
  try {
    const json = JSON.parse(text) as {
      error?: {
        code?: number;
        message?: string;
        error_user_title?: string;
        error_user_msg?: string;
      };
    };
    if (typeof json.error?.code === "number") code = json.error.code;
    if (json.error?.message) message = json.error.message;
    // A frase QUE A META MOSTRA AO USUÁRIO (#2098). O `message` dela é o
    // "Invalid parameter" que não diz nada — foi exatamente isso que escondeu …
    if (json.error?.error_user_msg || json.error?.error_user_title) {
      const title = json.error.error_user_title?.trim();
      const sentence = json.error.error_user_msg?.trim();
      message = [message, title, sentence].filter(Boolean).join(" — ").slice(0, 400);
    }
  } catch {
    // Corpo não-JSON num erro é o caso de gateway/WAF no meio. Fica o texto cru.
  }

  logger.warn("[conversoes.meta] envio recusado", {
    status: response.status,
    codigo: code,
    leadId: conversion.leadId,
  });

  if (response.status === 429 || response.status >= 500) {
    return { tipo: "transitorio", detalhe: `${response.status}: ${message}` };
  }
  return classifica4xx(code, message);
}

export const transporteMeta: TransporteDeConversao = {
  plataforma: "meta_ads",
  enviar: send,
};

/** Exportados para o teste poder vigiar as regras sem falar com a rede. */
export const INTERNOS = { hash, classifica4xx, IDADE_MAXIMA_MS: AGE_MAXIMUM_MS, VERSAO_DA_API: VERSION_OF_API } as const;
