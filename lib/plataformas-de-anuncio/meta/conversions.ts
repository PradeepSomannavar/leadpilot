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
const VERSAO_DA_API = VERSAO_PADRAO_DA_GRAPH;

/** O teto da plataforma. Evento mais velho que isto é recusado. */
const IDADE_MAXIMA_MS = 7 * 24 * 60 * 60 * 1000;

const TEMPO_LIMITE_MS = 10_000;

/** SHA-256 hex do valor normalizado, como a plataforma exige para dado pessoal. */
function hash(valor: string): string {
  return createHash("sha256").update(valor.trim().toLowerCase()).digest("hex");
}

/**
 * Um 4xx pode ser das duas naturezas, e a diferença decide retry vs. avisar o
 * humano. O código 190 (e a família 102/463) é token — humano.
 */
function classifica4xx(codigo: number | null, mensagem: string): ResultadoDeEnvio {
  if (codigo === 613 || codigo === 80004) {
    return { tipo: "transitorio", detalhe: `limite de chamadas (${codigo}): ${mensagem}` };
  }
  return { tipo: "permanente", detalhe: mensagem };
}

async function enviar(
  credencial: CredencialDeConversao,
  conversao: ConversaoOffline,
): Promise<ResultadoDeEnvio> {
  // Dois formatos e só dois: a compra, que exige valor (regra 1), e o evento de
  // ETAPA, que sai com o nome padrão escolhido na regra e sem valor — o negócio …
  const ehCompra = conversao.evento === "Purchase";
  const nomeNoFio = ehCompra ? "Purchase" : conversao.eventoNaPlataforma?.trim();
  if (ehCompra ? conversao.valorCentavos === null : !nomeNoFio)
    return {
      tipo: "permanente",
      detalhe: "This transport accepts purchases with an amount or stage events with Meta's name.",
    };
  const idadeMs = Date.now() - conversao.ocorridoEm.getTime();
  if (idadeMs > IDADE_MAXIMA_MS) {
    const dias = Math.floor(idadeMs / (24 * 60 * 60 * 1000));
    return {
      tipo: "permanente",
      detalhe:
        `event ${dias} days old — the platform refuses anything over 7. The sale closed on ${conversao.ocorridoEm.toISOString()} and can no longer be reported.`,
    };
  }

  // Com clique: anúncio clique-para-WhatsApp, `business_messaging` + `ctwa_clid`.
  // Sem clique:
  const comClique = conversao.cliqueDeOrigem.trim() !== "";
  // Até aqui valia o que o cabeçalho deste arquivo ainda registrava:
  const identidadeDoNavegador = conversao.identidadeDoNavegador ?? null;
  const temIdentidadeDaMeta = Boolean(identidadeDoNavegador?.fbc || identidadeDoNavegador?.fbp);
  if (!comClique && !temIdentidadeDaMeta && !conversao.telefone) {
    return {
      tipo: "permanente",
      detalhe:
        "Without the ad click and without a phone on the contact, Meta has no way to recognize the customer.",
    };
  }

  const userData: Record<string, unknown> = comClique ? { ctwa_clid: conversao.cliqueDeOrigem } : {};
  // O lead que chegou por FORMULÁRIO trouxe o clique da landing page, e a
  // identidade dele não é `ctwa_clid`:
  if (!comClique && identidadeDoNavegador) {
    const { fbc, fbp } = identidadeDoNavegador;
    if (fbc) userData.fbc = fbc;
    if (fbp) userData.fbp = fbp;
  }
  // A Meta cobra UM dos dois apenas quando a origem é `business_messaging` +
  // canal `whatsapp`.
  if (comClique) {
    const pageId = credencial.meta?.pageId ?? null;
    const wabaId = credencial.meta?.whatsappBusinessAccountId ?? null;
    if (pageId) userData.page_id = pageId;
    else if (wabaId) userData.whatsapp_business_account_id = wabaId;
    else
      logger.warn("[conversoes.meta] sem page_id nem whatsapp_business_account_id", {
        leadId: conversao.leadId,
        organizationId: conversao.organizationId,
        motivo: "identidade_ausente_em_settings_conversions",
      });
  }

  // Array de propósito: o formato aceita múltiplos valores por campo, e mandar
  // string crua onde ele espera lista é aceito com aviso e ignorado no match.
  if (conversao.telefone) userData.ph = [hash(conversao.telefone)];

  const customData: Record<string, unknown> = {};
  if (ehCompra && conversao.valorCentavos !== null) {
    customData.value = conversao.valorCentavos / 100;
    customData.currency = conversao.moeda.toUpperCase();
  }

  const corpo: Record<string, unknown> = {
    data: [
      {
        event_name: nomeNoFio,
        // Segundos, não milissegundos. Em ms o evento cai a ~55 mil anos no
        // futuro, e a resposta é 200 — some sem erro.
        event_time: Math.floor(conversao.ocorridoEm.getTime() / 1000),
        event_id: conversao.eventoId,
        ...(comClique
          ? { action_source: "business_messaging", messaging_channel: "whatsapp" }
          : { action_source: "system_generated" }),
        user_data: userData,
        ...(Object.keys(customData).length > 0 ? { custom_data: customData } : {}),
      },
    ],
  };
  if (credencial.testEventCode) corpo.test_event_code = credencial.testEventCode;

  const url =
    `${baseDaGraphDeAnuncio()}/${encodeURIComponent(credencial.datasetId)}/events`;

  let resposta: Response;
  try {
    resposta = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        // No header, nunca na query string: token em URL vaz(a) para log de
        // proxy e para o Sentry junto do breadcrumb da request.
        authorization: `Bearer ${credencial.accessToken}`,
      },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
    });
  } catch (erro) {
    return {
      tipo: "transitorio",
      detalhe: erro instanceof Error ? erro.message : "network failure",
    };
  }

  if (resposta.ok) {
    const corpo: unknown = await resposta.json().catch(() => null);
    if (
      corpo &&
      typeof corpo === "object" &&
      "events_received" in corpo &&
      corpo.events_received === 1
    ) {
      return { tipo: "ok" };
    }
    return { tipo: "transitorio", detalhe: "The platform didn't confirm receipt of the event." };
  }

  const texto = await resposta.text().catch(() => "");
  let codigo: number | null = null;
  let mensagem = texto.slice(0, 400);
  try {
    const json = JSON.parse(texto) as {
      error?: {
        code?: number;
        message?: string;
        error_user_title?: string;
        error_user_msg?: string;
      };
    };
    if (typeof json.error?.code === "number") codigo = json.error.code;
    if (json.error?.message) mensagem = json.error.message;
    // A frase QUE A META MOSTRA AO USUÁRIO (#2098). O `message` dela é o
    // "Invalid parameter" que não diz nada — foi exatamente isso que escondeu …
    if (json.error?.error_user_msg || json.error?.error_user_title) {
      const titulo = json.error.error_user_title?.trim();
      const frase = json.error.error_user_msg?.trim();
      mensagem = [mensagem, titulo, frase].filter(Boolean).join(" — ").slice(0, 400);
    }
  } catch {
    // Corpo não-JSON num erro é o caso de gateway/WAF no meio. Fica o texto cru.
  }

  logger.warn("[conversoes.meta] envio recusado", {
    status: resposta.status,
    codigo,
    leadId: conversao.leadId,
  });

  if (resposta.status === 429 || resposta.status >= 500) {
    return { tipo: "transitorio", detalhe: `${resposta.status}: ${mensagem}` };
  }
  return classifica4xx(codigo, mensagem);
}

export const transporteMeta: TransporteDeConversao = {
  plataforma: "meta_ads",
  enviar,
};

/** Exportados para o teste poder vigiar as regras sem falar com a rede. */
export const INTERNOS = { hash, classifica4xx, IDADE_MAXIMA_MS, VERSAO_DA_API } as const;
