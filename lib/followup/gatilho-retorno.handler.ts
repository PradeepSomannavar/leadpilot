
import type { EventHandler, HandlerResult } from "@/lib/event-log/dispatcher";
import { createAdminClient } from "@/lib/supabase/admin";
import { eventChannelDisabled } from "@/lib/channels/desativado";
import { createSupabaseFollowupGateDb } from "@/lib/followup/agent-followup-gate";
import { advanceActiveContactFollowups } from "@/lib/followup/aplicar-inbound";
import {
  RETURN_EVENT,
  applyReturnTrigger,
  createSupabaseReturnTriggerDb,
} from "@/lib/followup/gatilho-retorno";

export const FOLLOWUP_RETURN_TRIGGER_HANDLER_KEY = "followup-gatilho-retorno.v1";

export const followupReturnTriggerHandler: EventHandler = {
  key: FOLLOWUP_RETURN_TRIGGER_HANDLER_KEY,
  naOrgParada: "pula",
  events: [RETURN_EVENT],
  async handle(row): Promise<HandlerResult> {
    try {
      const admin = createAdminClient();


      if (await eventChannelDisabled(admin, row.organization_id, row.payload)) {
        return {
          consumer_key: FOLLOWUP_RETURN_TRIGGER_HANDLER_KEY,
          status: "skipped",
          detail: "canal_desativado",
        };
      }
      const summary = await applyReturnTrigger(
        {
          db: createSupabaseReturnTriggerDb(admin),
          gateDb: createSupabaseFollowupGateDb(admin),
          clock: () => new Date(),
        },
        row,
      );
      if (summary.enrolled > 0 && summary.contact_id) {
        await advanceActiveContactFollowups(admin, row.organization_id, summary.contact_id);
      }
      return {
        consumer_key: FOLLOWUP_RETURN_TRIGGER_HANDLER_KEY,
        status: summary.matched && summary.enrolled > 0 ? "ok" : "skipped",
        detail:
          `armados=${summary.pointers_armados} enrolled=${summary.enrolled} ` +
          `origem_obsoleta=${summary.skipped_stale_origin ?? 0} ja_vivo=${summary.skipped_existing} ` +
          `gate=${summary.pointers_barrados_pelo_gate} gap=${summary.skipped_gap} ` +
          `humano=${summary.skipped_humano} grupo=${summary.skipped_grupo} bloqueado=${summary.skipped_bloqueado}`,
      };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      return { consumer_key: FOLLOWUP_RETURN_TRIGGER_HANDLER_KEY, status: "error", detail };
    }
  },
};
