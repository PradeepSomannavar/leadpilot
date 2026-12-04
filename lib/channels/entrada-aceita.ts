import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

import { fecharArquivoDoWebhook } from "./arquivo-de-webhook";
import { processarEventoAceito, type InboundWebhookInput } from "./inbound";

export interface EntradaAceita {
  sessao: InboundWebhookInput["session"];
  rawBody: string;
  arquivoId: string;
}

export type DesfechoDaEntradaAceita =
  | { tipo: "processada" }
  | { tipo: "recusada"; motivo: string }
  | { tipo: "falhou"; detalhe: string };

export async function aceitarEntrada(admin: SupabaseClient, fileId: string): Promise<boolean> {
  try {
    const { data, error } = await admin
      .from("webhook_events_log")
      .update({ valid_signature: true })
      .eq("id", fileId)
      .eq("status", "received")
      .select("id");
    if (error) {
      logger.warn("[entrada-aceita] não consegui marcar a linha como aceita", {
        log_id: fileId,
        detail: error.message.slice(0, 160),
      });
      return false;
    }
    return ((data as { id: string }[] | null) ?? []).length === 1;
  } catch (err) {
    logger.warn("[entrada-aceita] não consegui marcar a linha como aceita", {
      log_id: fileId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
    return false;
  }
}

export async function processarEntradaAceita(
  admin: SupabaseClient,
  entry: EntradaAceita,
  options: { retomada?: boolean } = {},
): Promise<DesfechoDaEntradaAceita> {
  let r: Awaited<ReturnType<typeof processarEventoAceito>>;
  try {
    r = await processarEventoAceito(admin, {
      session: entry.sessao,
      rawBody: entry.rawBody,
      retomada: options.retomada,
    });
  } catch (err) {
    return { tipo: "falhou", detalhe: err instanceof Error ? err.message : "ingest_failed" };
  }

  if (r.ok) {
    await fecharArquivoDoWebhook(admin, entry.arquivoId, {
      status: "processed",
      validSignature: true,
      erro: typeof r.body.reason === "string" ? r.body.reason : null,
    });
    return { tipo: "processada" };
  }

  await fecharArquivoDoWebhook(admin, entry.arquivoId, {
    status: "error",
    validSignature: true,
    erro: r.message,
  });
  return { tipo: "recusada", motivo: r.message };
}

export async function registrarFalhaDaEntrada(
  admin: SupabaseClient,
  fileIdLocal: string,
  attemptsLocal: number,
  detailLocal: string,
): Promise<void> {
  try {
    const { error } = await admin
      .from("webhook_events_log")
      .update({ attempts: attemptsLocal, error_message: detailLocal.slice(0, 500) })
      .eq("id", fileIdLocal)
      .eq("status", "received");
    if (error) {
      logger.warn("[entrada-aceita] falha da entrada não registrada", {
        log_id: fileIdLocal,
        detail: error.message.slice(0, 160),
      });
    }
  } catch (err) {
    logger.warn("[entrada-aceita] falha da entrada não registrada", {
      log_id: fileIdLocal,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
  }
}

export async function processarDepoisDaResposta(
  admin: SupabaseClient,
  entryLocal: EntradaAceita & { requestId: string },
): Promise<DesfechoDaEntradaAceita> {
  const outcome = await processarEntradaAceita(admin, entryLocal);
  if (outcome.tipo === "falhou") {
    logger.warn("[entrada-aceita] ingestão depois da resposta falhou — fica para o reprocessamento", {
      organization_id: entryLocal.sessao.organization_id,
      channel_session_id: entryLocal.sessao.id,
      log_id: entryLocal.arquivoId,
      request_id: entryLocal.requestId,
      detail: outcome.detalhe.slice(0, 160),
    });
    await registrarFalhaDaEntrada(admin, entryLocal.arquivoId, 1, outcome.detalhe);
  }
  return outcome;
}
