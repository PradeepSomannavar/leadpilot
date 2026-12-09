import { audit } from "@/lib/audit";
import { createChannelPacing } from "@/lib/agent-engine/pacing/ledger-supabase";
import { createSupabaseNoticeDb } from "@/lib/escalation/aviso-ao-suporte";
import { createNoticeTransport } from "@/lib/escalation/aviso-ao-suporte.handler";
import type { EventHandler, HandlerResult } from "@/lib/event-log/dispatcher";
import { origemDoDreno } from "@/lib/event-log/origem-do-dreno";
import { createAdminClient } from "@/lib/supabase/admin";

import {
  type AppointmentNoticeDeps,
  applyAppointmentNotice,
  createSupabaseAppointmentNoticeDb,
} from "./aviso-de-agendamento";
import { ENTIDADE_DO_AGENDAMENTO } from "./tipos";
import { APPOINTMENT_NOTICE_EVENTS } from "./vocabulario-do-aviso-de-agendamento";

export const AVISO_DE_AGENDAMENTO_HANDLER_KEY = "agenda-aviso-no-whatsapp.v1";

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
        resourceType: ENTIDADE_DO_AGENDAMENTO,
        resourceId: entry.resourceId,
        bypassedRls: true,
        metadata: entry.metadata,
      });
    },
  };
}

export const appointmentNoticeOnWhatsAppHandler: EventHandler = {
  key: AVISO_DE_AGENDAMENTO_HANDLER_KEY,
  naOrgParada: "pula",
  events: [...APPOINTMENT_NOTICE_EVENTS],
  async handle(row): Promise<HandlerResult> {
    try {
      const outcome = await applyAppointmentNotice(
        { ...(await createAppointmentNoticeDeps()), origemDoDreno },
        row,
      );
      return {
        consumer_key: AVISO_DE_AGENDAMENTO_HANDLER_KEY,
        status: outcome.status,
        ...(outcome.retry_at ? { retry_at: outcome.retry_at } : {}),
        detail: outcome.detail,
      };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      return { consumer_key: AVISO_DE_AGENDAMENTO_HANDLER_KEY, status: "error", detail };
    }
  },
};
