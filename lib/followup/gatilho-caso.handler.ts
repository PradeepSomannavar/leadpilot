
import type { EventHandler, HandlerResult } from "@/lib/event-log/dispatcher";
import { createAdminClient } from "@/lib/supabase/admin";
import { createSupabaseFollowupGateDb } from "@/lib/followup/agent-followup-gate";
import {
  CASE_OPENED_EVENT,
  CASE_CLOSED_EVENT,
  applyCaseTrigger,
  createSupabaseCaseTriggerDb,
} from "@/lib/followup/gatilho-caso";

export const FOLLOWUP_CASE_TRIGGER_HANDLER_KEY = "followup-gatilho-caso.v1";

export const followupCaseTriggerHandler: EventHandler = {
  key: FOLLOWUP_CASE_TRIGGER_HANDLER_KEY,
  naOrgParada: "pula",
  events: [CASE_OPENED_EVENT, CASE_CLOSED_EVENT],
  async handle(row): Promise<HandlerResult> {
    try {
      const admin = createAdminClient();
      const summary = await applyCaseTrigger(
        {
          db: createSupabaseCaseTriggerDb(admin),
          gateDb: createSupabaseFollowupGateDb(admin),
          clock: () => new Date(),
        },
        row,
      );
      return {
        consumer_key: FOLLOWUP_CASE_TRIGGER_HANDLER_KEY,


        status: summary.matched && summary.enrolled > 0 ? "ok" : "skipped",


        detail:
          `armados=${summary.pointers_armados} enrolled=${summary.enrolled} ` +
          `origem_obsoleta=${summary.skipped_stale_origin ?? 0} ja_vivo=${summary.skipped_existing} gate=${summary.pointers_barrados_pelo_gate} ` +
          `sem_contato=${summary.sem_contato} cancelados=${summary.cancelados} ` +
          `vencidos=${summary.vencidos}`,
      };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      return { consumer_key: FOLLOWUP_CASE_TRIGGER_HANDLER_KEY, status: "error", detail };
    }
  },
};
