import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { RETENCAO_TETO_DIAS } from "@/lib/retencao/politica";

export const LOTE_PADRAO = 500;

export interface ResultadoDaPoda {
  esvaziadas: number;
  apagadas: number;
  temMais: boolean;
}

export class ErroAoApagarLinhasVelhas extends Error {
  readonly parcial: ResultadoDaPoda;

  constructor(messageLocal: string, partial: ResultadoDaPoda) {
    super(messageLocal);
    this.name = "ErroAoApagarLinhasVelhas";
    this.parcial = partial;
  }
}

function limitIn(days: number): string {
  return new Date(Date.now() - Math.min(days, RETENCAO_TETO_DIAS) * 86_400_000).toISOString();
}

export async function podarArquivoDeWebhooks(
  admin: SupabaseClient,
  options: { diasComCorpo: number; diasParaApagar: number; lote?: number },
): Promise<ResultadoDaPoda> {
  const batch = options.lote ?? LOTE_PADRAO;

  const { data: targets, error: errorSearch } = await admin
    .from("webhook_events_log")
    .select("id,received_at")
    .is("archived_at", null)
    .lt("received_at", limitIn(options.diasComCorpo))
    .order("received_at", { ascending: true })
    .limit(batch);

  if (errorSearch) {
    logger.warn("[retencao-webhook] não consegui escolher as linhas", {
      detail: errorSearch.message.slice(0, 160),
    });
    return { esvaziadas: 0, apagadas: 0, temMais: false };
  }

  const rows = (targets ?? []) as { id: string; received_at: string }[];
  const cutoff = rows.length > 0 ? (rows[rows.length - 1]?.received_at ?? null) : null;
  let cleared = 0;

  if (cutoff !== null) {
    const { data: clearedRows, error: errorUpdate } = await admin
      .from("webhook_events_log")
      .update({
        raw_body: null,
        payload_parsed: null,
        headers: null,
        archived_at: new Date().toISOString(),
      })
      .is("archived_at", null)
      .lte("received_at", cutoff)
      .select("id");

    if (errorUpdate) {
      logger.warn("[retencao-webhook] não consegui esvaziar o lote", {
        detail: errorUpdate.message.slice(0, 160),
      });
    } else {
      cleared = (clearedRows ?? []).length;
    }
  }

  const { data: deletedRows, error: errorDelete } = await admin
    .from("webhook_events_log")
    .delete()
    .lt("received_at", limitIn(options.diasParaApagar))
    .select("id")
    .order("id")
    .limit(batch);

  if (errorDelete) {
    throw new ErroAoApagarLinhasVelhas(`webhook_events_log: ${errorDelete.message}`, {
      esvaziadas: cleared,
      apagadas: 0,
      temMais: rows.length >= batch,
    });
  }

  return {
    esvaziadas: cleared,
    apagadas: (deletedRows ?? []).length,
    temMais: rows.length >= batch,
  };
}
