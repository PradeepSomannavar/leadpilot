/** O CORPO CRU DO QUE O PROVEDOR MANDOU. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

import { TELEGRAM_SECRET_HEADER } from "./bot/webhook";

/** Cabeçalhos que NUNCA entram no arquivo, por menor que seja a chance. */
// `asaas-access-token` (spec da cobrança do revendedor §2.4): o Asaas autentica
// o webhook com um token ESTÁTICO no cabeçalho — é a credencial inteira, não uma …
const PROIBIDOS = ["authorization", "cookie", "x-api-key", "asaas-access-token", TELEGRAM_SECRET_HEADER];

/** Cabeçalhos sanitizados. */
export function cabecalhosSeguros(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((valor, chave) => {
    if (PROIBIDOS.includes(chave.toLowerCase())) return;
    out[chave] = valor;
  });
  return out;
}

/**
 * Abre a linha do arquivo. Devolve o id para o fechamento, ou `null` quando não
 * deu — e "não deu" não interrompe a ingestão que roda ANTES da resposta:
 */
export async function abrirArquivoDoWebhook(
  admin: SupabaseClient,
  entrada: {
    organizationId: string;
    channelSessionId: string;
    provider: string;
    rawBody: string;
    headers: Headers;
  },
): Promise<string | null> {
  let parsed: Record<string, unknown> | null = null;
  try {
    const v = JSON.parse(entrada.rawBody) as unknown;
    // Só objeto vai para a coluna `jsonb`: um payload que seja lista ou escalar
    // é legítimo em JSON e não cabe no formato desta coluna.
    parsed = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    // Corpo que não é JSON é EXATAMENTE o que se quer arquivar: é o caso que
    // ninguém consegue reproduzir depois. `raw_body` guarda ele inteiro.
    parsed = null;
  }

  try {
    const { data, error } = await admin
      .from("webhook_events_log")
      .insert({
        organization_id: entrada.organizationId,
        channel_session_id: entrada.channelSessionId,
        // Vem da SESSÃO, nunca de um literal: a rota não pode nomear canal, e
        // o `lint:channels` reprova quem tenta.
        provider: entrada.provider,
        http_method: "POST",
        headers: cabecalhosSeguros(entrada.headers),
        raw_body: entrada.rawBody,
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

/** Fecha a linha com o desfecho. */
export async function fecharArquivoDoWebhook(
  admin: SupabaseClient,
  id: string | null,
  desfecho: { status: "processed" | "error"; validSignature: boolean | null; erro?: string | null },
): Promise<void> {
  if (!id) return;
  try {
    await admin
      .from("webhook_events_log")
      .update({
        status: desfecho.status,
        valid_signature: desfecho.validSignature,
        error_message: desfecho.erro ?? null,
        processed_at: new Date().toISOString(),
      })
      .eq("id", id);
  } catch {
    // A linha `received` já está gravada com o corpo cru, que é o que importa.
    // Falhar aqui não pode derrubar a resposta ao provedor.
  }
}

/** Só a rodada que encontrou a linha ainda pendente pode registrar a desistência. */
export async function marcarArquivoDoWebhookComoMorto(
  admin: SupabaseClient,
  linha: { id: string; organization_id: string | null },
  pendente: { status: "received" | "error"; attempts: number },
  desfecho: { motivo: string; tentativas: number },
): Promise<"gravado" | "mudou" | "falhou"> {
  const update = admin
    .from("webhook_events_log")
    .update({
      status: "dead",
      attempts: desfecho.tentativas,
      error_message: desfecho.motivo.slice(0, 500),
    })
    .eq("id", linha.id)
    .eq("status", pendente.status)
    .eq("attempts", pendente.attempts);
  const daOrg =
    linha.organization_id === null
      ? update.is("organization_id", null)
      : update.eq("organization_id", linha.organization_id);
  const { data, error } = await daOrg.select("id");
  if (error) {
    logger.error("[webhook-replay] não marcou a linha como morta", {
      log_id: linha.id,
      detail: error.message,
    });
    return "falhou";
  }
  return data?.length ? "gravado" : "mudou";
}
