import { createHash } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

import { cabecalhosSeguros } from "../arquivo-de-webhook";
import { CHANNEL_PROVIDER_META } from "../capabilities";
import type { MetaWebhookSession } from "./session";

export const MOTIVO_DO_CONTRATO_VIOLADO = "contrato_violado";

export const TITULO_DO_AVISO_DE_CONTRATO = "Meta's webhook received a payload outside the contract";

export const CORPO_DO_AVISO_DE_CONTRATO =
  "The Cloud API delivered a body that doesn't follow the channel's contract. The event was filed as an error and Meta got a 200, so there's no redelivery: if this repeats, the webhook format changed and messages may be failing to come in. Check the events with error status in webhook_events_log and the Meta webhook route's log.";

const KIND_OF_NOTICE = "other";

export interface RecusaRegistradaDoWebhookMeta {
  logId: string;
  arquivo: "novo" | "ja_existia" | "falhou";
  aviso: "aberto" | "ja_aberto" | "falhou";
}

function idOfDelivery(organizationId: string, token: string, rawBody: string): string {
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
  b[6] = (b[6]! & 0x0f) | 0x50;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const hex = b.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function asObject(rawBody: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(rawBody) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function registrarRecusaDoWebhookMeta(
  admin: SupabaseClient,
  entry: {
    sessao: MetaWebhookSession;
    token: string;
    rawBody: string;
    headers: Headers;
    campos: readonly string[];
    requestId: string;
  },
): Promise<RecusaRegistradaDoWebhookMeta> {
  const id = idOfDelivery(entry.sessao.organizationId, entry.token, entry.rawBody);
  const reason = `${MOTIVO_DO_CONTRATO_VIOLADO}: ${entry.campos.join(", ")}`;

  let file: RecusaRegistradaDoWebhookMeta["arquivo"] = "falhou";
  try {
    const { error } = await admin
      .from("webhook_events_log")
      .insert({
        id,
        organization_id: entry.sessao.organizationId,
        channel_session_id: entry.sessao.id,
        provider: CHANNEL_PROVIDER_META,
        webhook_path_token: entry.token,
        http_method: "POST",
        headers: cabecalhosSeguros(entry.headers),
        raw_body: entry.rawBody,
        payload_parsed: asObject(entry.rawBody),
        signature_header: entry.headers.get("x-hub-signature-256"),
        // A assinatura CONFERIU (a rota só chega aqui depois do HMAC): `false`
        // aqui mandaria quem investiga procurar um segredo errado que não existe.
        valid_signature: true,
        event_type: null,
        external_id: null,
        status: "error",
        error_message: reason,
        attempts: 0,
      })
      .select("id")
      .maybeSingle();

    if (!error) {
      file = "novo";
    } else if (error.code === "23505") {
      file = "ja_existia";
    } else {
      logger.error("[meta.webhook] não consegui arquivar a recusa", {
        request_id: entry.requestId,
        log_id: id,
        detail: error.message.slice(0, 160),
      });
    }
  } catch (err) {
    logger.error("[meta.webhook] não consegui arquivar a recusa", {
      request_id: entry.requestId,
      log_id: id,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
  }

  const notice = await openNoticeOfRejection(admin, entry.sessao.organizationId);
  return { logId: id, arquivo: file, aviso: notice };
}

async function openNoticeOfRejection(
  admin: SupabaseClient,
  organizationId: string,
): Promise<RecusaRegistradaDoWebhookMeta["aviso"]> {
  try {
    const { error } = await admin.from("agent_inbox_items").insert({
      organization_id: organizationId,
      kind: KIND_OF_NOTICE,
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
