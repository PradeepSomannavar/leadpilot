
import { applyReplyToCampaign } from "@/lib/campaigns/resposta";
import type { EventHandler, HandlerResult } from "@/lib/event-log/dispatcher";
import { createAdminClient } from "@/lib/supabase/admin";

export const CAMPAIGN_REPLY_HANDLER_KEY = "campanha-resposta.v1";

export const campaignReplyHandler: EventHandler = {
  key: CAMPAIGN_REPLY_HANDLER_KEY,
  naOrgParada: "roda",
  events: ["message.received"],
  async handle(row): Promise<HandlerResult> {
    const contactId = typeof row.payload.contact_id === "string" ? row.payload.contact_id : null;
    if (!contactId) {
      return {
        consumer_key: CAMPAIGN_REPLY_HANDLER_KEY,
        status: "skipped",
        detail: "event without contact_id",
      };
    }

    try {
      const summary = await applyReplyToCampaign(createAdminClient(), {
        organizationId: row.organization_id,
        contactId,


        recebidoEm: momentOfEvent(row),
      });
      return {
        consumer_key: CAMPAIGN_REPLY_HANDLER_KEY,


        status: summary.atribuiu || summary.optOut > 0 ? "ok" : "skipped",
        detail: `atribuiu=${summary.atribuiu} opt_out=${summary.optOut}`,
      };
    } catch (err) {
      return {
        consumer_key: CAMPAIGN_REPLY_HANDLER_KEY,
        status: "error",
        detail: err instanceof Error ? err.message : String(err),
      };
    }
  },
};


function momentOfEvent(row: { created_at?: string | Date | null }): Date {
  if (row.created_at) {
    const d = new Date(row.created_at);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date();
}
