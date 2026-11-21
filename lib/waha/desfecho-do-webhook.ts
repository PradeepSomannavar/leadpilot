/** O DESFECHO DE UM EVENTO WAHA — o mesmo para a rota e para o reprocessamento. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { FalhaTransitoriaDeIngestao, PREFIXO_TRANSITORIA } from "@/lib/waha/falha-transitoria";
import type { WahaEnvelope } from "@/lib/waha/envelope";
import { dispatchWahaEvent } from "@/lib/waha/ingest";

type Admin = Parameters<typeof dispatchWahaEvent>[0];
type Sessao = Parameters<typeof dispatchWahaEvent>[1];

export type DesfechoDoEvento = "processado" | "tentar_de_novo" | "desistiu";

/** Segundos sugeridos ao WAHA no `Retry-After` do 503. */
export const REENTREGA_EM_SEGUNDOS = 5;

async function gravarDesfecho(
  admin: Admin,
  logId: string | null,
  campos: { status: "processed" | "error"; error_message: string | null },
): Promise<void> {
  if (!logId) return;
  try {
    const { error } = await (admin as unknown as SupabaseClient)
      .from("webhook_events_log")
      .update(campos)
      .eq("id", logId);
    if (error) {
      logger.warn("[waha.webhook] desfecho do evento não gravado", { log_id: logId, detail: error.message });
    }
  } catch (err) {
    logger.warn("[waha.webhook] desfecho do evento não gravado", {
      log_id: logId,
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function processarEventoWaha(
  admin: Admin,
  session: Sessao,
  envelope: WahaEnvelope,
  requestId: string,
  logId: string | null,
): Promise<DesfechoDoEvento> {
  try {
    await dispatchWahaEvent(admin, session, envelope, requestId);
  } catch (err) {
    if (err instanceof FalhaTransitoriaDeIngestao) {
      logger.warn("[waha.webhook] banco indisponível na ingestão — pedindo nova tentativa", {
        request_id: requestId,
        log_id: logId,
        etapa: err.etapa,
        codigo: err.codigo,
      });
      await gravarDesfecho(admin, logId, {
        status: "error",
        error_message: `${PREFIXO_TRANSITORIA} ${err.message}`.slice(0, 500),
      });
      return "tentar_de_novo";
    }
    const detalhe = err instanceof Error ? err.message : String(err);
    logger.error("[waha.webhook] handler failed", { request_id: requestId, log_id: logId, detail: detalhe });
    await gravarDesfecho(admin, logId, { status: "error", error_message: `handler: ${detalhe}`.slice(0, 500) });
    return "desistiu";
  }
  await gravarDesfecho(admin, logId, { status: "processed", error_message: null });
  return "processado";
}
