/** A RECUSA DO WEBHOOK DA META NÃO PODE PEDIR REENTREGA (issue #290, item 3). */
import { createHash } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

import { cabecalhosSeguros } from "../arquivo-de-webhook";
import { CHANNEL_PROVIDER_META } from "../capabilities";
import type { MetaWebhookSession } from "./session";

/**
 * O prefixo do motivo, o MESMO do lado WAHA (`lib/waha/envelope.ts` +
 * `contrato_violado`):
 */
export const MOTIVO_DO_CONTRATO_VIOLADO = "contrato_violado";

/** Título estável: é ele que deduplica a abertura do aviso entre entregas. */
export const TITULO_DO_AVISO_DE_CONTRATO = "Meta's webhook received a payload outside the contract";

/**
 * Corpo FIXO, e de propósito: o motivo técnico (com os nomes dos campos) fica no
 * arquivo e no log.
 */
export const CORPO_DO_AVISO_DE_CONTRATO =
  "The Cloud API delivered a body that doesn't follow the channel's contract. The event was filed as an error and Meta got a 200, so there's no redelivery: if this repeats, the webhook format changed and messages may be failing to come in. Check the events with error status in webhook_events_log and the Meta webhook route's log.";

/** `kind` fechado por CHECK; `other` = degradação operacional, como nos outros avisos da casa. */
const KIND_DO_AVISO = "other";

export interface RecusaRegistradaDoWebhookMeta {
  /** O `id` da linha no arquivo — o mesmo nas reentregas da MESMA entrega. */
  logId: string;
  /**
   * O desfecho do arquivo, e são TRÊS de propósito: `ja_existia` é a reentrega
   * da Meta deduplicada pelo `id`, e `falhou` é o banco tendo recusado a …
   */
  arquivo: "novo" | "ja_existia" | "falhou";
  /** `falhou` = a Central não aceitou o aviso agora (fica para a próxima entrega). */
  aviso: "aberto" | "ja_aberto" | "falhou";
}

/** UUID derivado do conteúdo da entrega. */
function idDaEntrega(organizationId: string, token: string, rawBody: string): string {
  const digest = createHash("sha256")
    .update(organizationId)
    .update("\u0000")
    .update(CHANNEL_PROVIDER_META)
    .update("\u0000")
    .update(token)
    .update("\u0000")
    .update(rawBody)
    .digest();

  const b = Buffer.from(digest.subarray(0, 16));
  b[6] = (b[6]! & 0x0f) | 0x50; // versão 5
  b[8] = (b[8]! & 0x3f) | 0x80; // variante RFC 4122
  const hex = b.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** `jsonb` só aceita objeto: lista e escalar são JSON legítimo e não cabem na coluna. */
function comoObjeto(rawBody: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(rawBody) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Arquiva a recusa e avisa a Central. Nunca lança — ver o cabeçalho. */
export async function registrarRecusaDoWebhookMeta(
  admin: SupabaseClient,
  entrada: {
    sessao: MetaWebhookSession;
    token: string;
    rawBody: string;
    headers: Headers;
    /** Nomes dos campos recusados — o VALOR recusado é dado de cliente e não vai para o arquivo. */
    campos: readonly string[];
    requestId: string;
  },
): Promise<RecusaRegistradaDoWebhookMeta> {
  const id = idDaEntrega(entrada.sessao.organizationId, entrada.token, entrada.rawBody);
  const motivo = `${MOTIVO_DO_CONTRATO_VIOLADO}: ${entrada.campos.join(", ")}`;

  let arquivo: RecusaRegistradaDoWebhookMeta["arquivo"] = "falhou";
  try {
    const { error } = await admin
      .from("webhook_events_log")
      .insert({
        id,
        organization_id: entrada.sessao.organizationId,
        channel_session_id: entrada.sessao.id,
        provider: CHANNEL_PROVIDER_META,
        webhook_path_token: entrada.token,
        http_method: "POST",
        headers: cabecalhosSeguros(entrada.headers),
        raw_body: entrada.rawBody,
        payload_parsed: comoObjeto(entrada.rawBody),
        signature_header: entrada.headers.get("x-hub-signature-256"),
        // A assinatura CONFERIU (a rota só chega aqui depois do HMAC): `false`
        // aqui mandaria quem investiga procurar um segredo errado que não existe.
        valid_signature: true,
        // Sem `event_type` de provedor: o payload não chegou a ser classificado,
        // e inventar um nome seria mentir sobre o fio.
        event_type: null,
        external_id: null,
        status: "error",
        error_message: motivo,
        attempts: 0,
      })
      .select("id")
      .maybeSingle();

    if (!error) {
      arquivo = "novo";
    } else if (error.code === "23505") {
      arquivo = "ja_existia";
    } else {
      // Falha que não é dedup: o corpo cru é justamente o que se queria guardar,
      // então isso vai para o log com força (o aviso abaixo ainda é tentado).
      logger.error("[meta.webhook] não consegui arquivar a recusa", {
        request_id: entrada.requestId,
        log_id: id,
        detail: error.message.slice(0, 160),
      });
    }
  } catch (err) {
    logger.error("[meta.webhook] não consegui arquivar a recusa", {
      request_id: entrada.requestId,
      log_id: id,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
  }

  const aviso = await abrirAvisoDaRecusa(admin, entrada.sessao.organizationId);
  return { logId: id, arquivo, aviso };
}

/**
 * Uma chamada, dois desfechos possíveis de "já existe": o índice único parcial
 * da Central (`23505`) ou qualquer erro de escrita.
 */
async function abrirAvisoDaRecusa(
  admin: SupabaseClient,
  organizationId: string,
): Promise<RecusaRegistradaDoWebhookMeta["aviso"]> {
  try {
    const { error } = await admin.from("agent_inbox_items").insert({
      organization_id: organizationId,
      kind: KIND_DO_AVISO,
      severity: "warn",
      title: TITULO_DO_AVISO_DE_CONTRATO,
      body: CORPO_DO_AVISO_DE_CONTRATO,
      ref_kind: null,
      ref_id: null,
    });
    if (!error) return "aberto";
    if (error.code === "23505") return "ja_aberto";
    logger.warn("[meta.webhook] não consegui avisar a Central sobre a recusa", {
      organization_id: organizationId,
      detail: error.message.slice(0, 160),
    });
    return "falhou";
  } catch (err) {
    logger.warn("[meta.webhook] não consegui avisar a Central sobre a recusa", {
      organization_id: organizationId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
    return "falhou";
  }
}
