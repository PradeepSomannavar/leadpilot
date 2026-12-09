import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import {
  parseRetention,
  DEFAULT_LEAD_CAPTURE_RETENTION_DAYS,
  MIN_LEAD_CAPTURE_RETENTION_DAYS,
} from "@/lib/retention/politica";

export const DEFAULT_LEAD_CAPTURE_BATCH_SIZE = 500;

export interface LeadCapturePruneResult {
  apagadas: number;
  temMais: boolean;
  diasAplicados: number;
}

export async function pruneLeadCaptureHistory(
  admin: SupabaseClient,
  options: { diasBrutos: string | undefined; lote?: number },
): Promise<LeadCapturePruneResult> {
  const batch = options.lote ?? DEFAULT_LEAD_CAPTURE_BATCH_SIZE;
  const policy = parseRetention(options.diasBrutos, {
    chave: "LEAD_CAPTURE_RETENTION_DAYS",
    padrao: DEFAULT_LEAD_CAPTURE_RETENTION_DAYS,
    piso: MIN_LEAD_CAPTURE_RETENTION_DAYS,
  });
  if (policy.aviso !== null) {
    logger.warn("[retencao-captacao] o valor configurado não foi usado como escrito", {
      detail: policy.aviso,
    });
  }
  const days = policy.dias;
  const limitLocal = new Date(Date.now() - days * 86_400_000).toISOString();

  const { data, error } = await admin
    .from("webhook_lead_captures")
    .delete()
    .lt("received_at", limitLocal)
    .select("id")
    .order("id")
    .limit(batch);

  if (error) {
    throw new Error(`webhook_lead_captures: ${error.message}`);
  }

  const deleted = (data ?? []).length;
  return { apagadas: deleted, temMais: deleted >= batch, diasAplicados: days };
}
