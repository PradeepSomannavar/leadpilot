/**
 * Adapter fino que pluga `aplicaGatilhoDeCaso` (lib/followup/gatilho-caso.ts) no
 * dispatcher genérico do `event_log` — mesmo padrão de …
 */
import type { EventHandler, HandlerResult } from "@/lib/event-log/dispatcher";
import { createAdminClient } from "@/lib/supabase/admin";
import { createSupabaseFollowupGateDb } from "@/lib/followup/agent-followup-gate";
import {
  EVENTO_CASO_ABERTO,
  EVENTO_CASO_FECHADO,
  aplicaGatilhoDeCaso,
  createSupabaseGatilhoCasoDb,
} from "@/lib/followup/gatilho-caso";

export const FOLLOWUP_GATILHO_CASO_HANDLER_KEY = "followup-gatilho-caso.v1";

export const followupGatilhoCasoHandler: EventHandler = {
  key: FOLLOWUP_GATILHO_CASO_HANDLER_KEY,
  naOrgParada: "pula",
  events: [EVENTO_CASO_ABERTO, EVENTO_CASO_FECHADO],
  async handle(row): Promise<HandlerResult> {
    try {
      const admin = createAdminClient();
      const summary = await aplicaGatilhoDeCaso(
        {
          db: createSupabaseGatilhoCasoDb(admin),
          gateDb: createSupabaseFollowupGateDb(admin),
          clock: () => new Date(),
        },
        row,
      );
      return {
        consumer_key: FOLLOWUP_GATILHO_CASO_HANDLER_KEY,
        // `ok` DESCARTA o `detail` (lib/event-log/drain.ts): só o de `skipped`
        // sobrevive na linha do event_log.
        status: summary.matched && summary.enrolled > 0 ? "ok" : "skipped",
        // Cada contador aqui existe porque, sem ele, um desfecho vira
        // indistinguível de outro.
        detail:
          `armados=${summary.pointers_armados} enrolled=${summary.enrolled} ` +
          `origem_obsoleta=${summary.skipped_stale_origin ?? 0} ja_vivo=${summary.skipped_existing} gate=${summary.pointers_barrados_pelo_gate} ` +
          `sem_contato=${summary.sem_contato} cancelados=${summary.cancelados} ` +
          `vencidos=${summary.vencidos}`,
      };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      return { consumer_key: FOLLOWUP_GATILHO_CASO_HANDLER_KEY, status: "error", detail };
    }
  },
};
