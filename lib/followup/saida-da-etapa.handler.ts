
import type { EventHandler, HandlerResult } from "@/lib/event-log/dispatcher";
import { createAdminClient } from "@/lib/supabase/admin";
import { EVENTO_DE_ETAPA } from "@/lib/followup/gatilho-etapa";
import { aplicaSaidaDaEtapa, createSupabaseSaidaDaEtapaDb } from "@/lib/followup/saida-da-etapa";

export const FOLLOWUP_SAIDA_DA_ETAPA_HANDLER_KEY = "followup-saida-da-etapa.v1";

export const followupSaidaDaEtapaHandler: EventHandler = {
  key: FOLLOWUP_SAIDA_DA_ETAPA_HANDLER_KEY,

  naOrgParada: "roda",
  events: [EVENTO_DE_ETAPA],
  async handle(row): Promise<HandlerResult> {
    try {
      const summary = await aplicaSaidaDaEtapa(
        { db: createSupabaseSaidaDaEtapaDb(createAdminClient()), clock: () => new Date() },
        row,
      );
      return {
        consumer_key: FOLLOWUP_SAIDA_DA_ETAPA_HANDLER_KEY,


        status: summary.canceladas > 0 ? "ok" : "skipped",
        detail:
          `armados=${summary.pointers_armados} inscricoes=${summary.inscricoes_encontradas} ` +
          `canceladas=${summary.canceladas} ja_encerradas=${summary.ja_encerradas} ` +
          `sem_contato=${summary.sem_contato} proprio_ator=${summary.proprio_ator}`,
      };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      return { consumer_key: FOLLOWUP_SAIDA_DA_ETAPA_HANDLER_KEY, status: "error", detail };
    }
  },
};
