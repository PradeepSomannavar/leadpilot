import { audit } from "@/lib/audit";
import { createChannelPacing } from "@/lib/agent-engine/pacing/ledger-supabase";
import { createSupabaseNoticeDb } from "@/lib/escalation/notice-on-support";
import { createNoticeTransport } from "@/lib/escalation/notice-on-support.handler";
import type { EventHandler, HandlerResult } from "@/lib/event-log/dispatcher";
import { origemDoDreno } from "@/lib/event-log/dreno-source";
import { createAdminClient } from "@/lib/supabase/admin";

import {
  type AppointmentNoticeDeps,
  applyAppointmentNotice,
  createSupabaseAppointmentNoticeDb,
} from "./appointment-notice";
import { APPOINTMENT_ENTITY } from "./types";
import { APPOINTMENT_NOTICE_EVENTS } from "./appointment-notice-vocabulary";

export const APPOINTMENT_NOTICE_HANDLER_KEY = "agenda-aviso-no-whatsapp.v1";

export async function createAppointmentNoticeDeps(): Promise<Omit<AppointmentNoticeDeps, "origemDoDreno">> {
  const admin = createAdminClient();
  return {
    db: createSupabaseAppointmentNoticeDb(admin, createSupabaseNoticeDb(admin)),
    transporte: await createNoticeTransport(admin),
    pacing: await createChannelPacing(admin),
    clock: () => new Date(),
    audita: (entry) => {
      void audit({
        action: entry.action,
        organizationId: entry.organizationId,
        resourceType: APPOINTMENT_ENTITY,
        resourceId: entry.resourceId,
        bypassedRls: true,
        metadata: entry.metadata,
      });
    },
  };
}

export const appointmentNoticeOnWhatsAppHandler: EventHandler = {
  key: APPOINTMENT_NOTICE_HANDLER_KEY,
  naOrgParada: "pula",
  events: [...APPOINTMENT_NOTICE_EVENTS],
  async handle(row): Promise<HandlerResult> {
    try {
      const outcome = await applyAppointmentNotice(
        { ...(await createAppointmentNoticeDeps()), origemDoDreno },
        row,
      );
      return {
        consumer_key: APPOINTMENT_NOTICE_HANDLER_KEY,
        status: outcome.status,
        ...(outcome.retry_at ? { retry_at: outcome.retry_at } : {}),
        detail: outcome.detail,
      };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      return { consumer_key: APPOINTMENT_NOTICE_HANDLER_KEY, status: "error", detail };
    }
  },
};
