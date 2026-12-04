import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

import { TELEGRAM_SECRET_HEADER } from "./bot/webhook";

const FORBIDDEN_ITEMS = ["authorization", "cookie", "x-api-key", "asaas-access-token", TELEGRAM_SECRET_HEADER];

export function cabecalhosSeguros(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => {
    if (FORBIDDEN_ITEMS.includes(key.toLowerCase())) return;
    out[key] = value;
  });
  return out;
}

export async function abrirArquivoDoWebhook(
  admin: SupabaseClient,
  entry: {
    organizationId: string;
    channelSessionId: string;
    provider: string;
    rawBody: string;
    headers: Headers;
  },
): Promise<string | null> {
  let parsed: Record<string, unknown> | null = null;
  try {
    const v = JSON.parse(entry.rawBody) as unknown;
    parsed = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    parsed = null;
  }

  try {
    const { data, error } = await admin
      .from("webhook_events_log")
      .insert({
        organization_id: entry.organizationId,
        channel_session_id: entry.channelSessionId,
        provider: entry.provider,
        http_method: "POST",
        headers: cabecalhosSeguros(entry.headers),
        raw_body: entry.rawBody,
        payload_parsed: parsed,
        status: "received",
        attempts: 0,
      })
      .select("id")
      .maybeSingle();

    if (error) {
      logger.warn("[arquivo-webhook] não consegui abrir a linha", {
        detail: error.message.slice(0, 160),
      });
      return null;
    }
    return (data as { id: string } | null)?.id ?? null;
  } catch (err) {
    logger.warn("[arquivo-webhook] não consegui abrir a linha", {
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
    return null;
  }
}

export async function fecharArquivoDoWebhook(
  admin: SupabaseClient,
  id: string | null,
  outcome: { status: "processed" | "error"; validSignature: boolean | null; erro?: string | null },
): Promise<void> {
  if (!id) return;
  try {
    await admin
      .from("webhook_events_log")
      .update({
        status: outcome.status,
        valid_signature: outcome.validSignature,
        error_message: outcome.erro ?? null,
        processed_at: new Date().toISOString(),
      })
      .eq("id", id);
  } catch {
    // A linha `received` já está gravada com o corpo cru, que é o que importa.
    // Falhar aqui não pode derrubar a resposta ao provedor.
  }
}

export async function marcarArquivoDoWebhookComoMorto(
  admin: SupabaseClient,
  row: { id: string; organization_id: string | null },
  pending: { status: "received" | "error"; attempts: number },
  outcomeLocal: { motivo: string; tentativas: number },
): Promise<"gravado" | "mudou" | "falhou"> {
  const update = admin
    .from("webhook_events_log")
    .update({
      status: "dead",
      attempts: outcomeLocal.tentativas,
      error_message: outcomeLocal.motivo.slice(0, 500),
    })
    .eq("id", row.id)
    .eq("status", pending.status)
    .eq("attempts", pending.attempts);
  const ofOrg =
    row.organization_id === null
      ? update.is("organization_id", null)
      : update.eq("organization_id", row.organization_id);
  const { data, error } = await ofOrg.select("id");
  if (error) {
    logger.error("[webhook-replay] não marcou a linha como morta", {
      log_id: row.id,
      detail: error.message,
    });
    return "falhou";
  }
  return data?.length ? "gravado" : "mudou";
}
