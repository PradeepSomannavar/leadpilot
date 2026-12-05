
import type { EventHandler, HandlerResult } from "@/lib/event-log/dispatcher";
import { createAdminClient } from "@/lib/supabase/admin";
import { STAGE_EVENT } from "@/lib/followup/gatilho-etapa";
import { applyStageExit, createSupabaseStageExitDb } from "@/lib/followup/saida-da-etapa";

export const FOLLOWUP_STAGE_EXIT_HANDLER_KEY = "followup-saida-da-etapa.v1";

export const followupStageExitHandler: EventHandler = {
  key: FOLLOWUP_STAGE_EXIT_HANDLER_KEY,

  naOrgParada: "roda",
  events: [STAGE_EVENT],
  async handle(row): Promise<HandlerResult> {
    try {
      const summary = await applyStageExit(
        { db: createSupabaseStageExitDb(createAdminClient()), clock: () => new Date() },
        row,
      );
      return {
        consumer_key: FOLLOWUP_STAGE_EXIT_HANDLER_KEY,


        status: summary.canceladas > 0 ? "ok" : "skipped",
        detail:
          `armados=${summary.pointers_armados} inscricoes=${summary.inscricoes_encontradas} ` +
          `canceladas=${summary.canceladas} ja_encerradas=${summary.ja_encerradas} ` +
          `sem_contato=${summary.sem_contato} proprio_ator=${summary.proprio_ator}`,
      };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      return { consumer_key: FOLLOWUP_STAGE_EXIT_HANDLER_KEY, status: "error", detail };
    }
  },
};
