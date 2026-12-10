import type { SupabaseClient } from "@supabase/supabase-js";

import { noticePayload } from "@/lib/calendar/appointment-notice-payload";
import { afterSlotReleased } from "@/lib/calendar/waitlist-offer-supabase";
import { transitionTrigger, type PreviousStatus } from "@/lib/calendar/loop";
import { ENTIDADE_DO_AGENDAMENTO } from "@/lib/calendar/types";
import { logger } from "@/lib/logger";

export interface AppointmentState {
  id: string;
  contact_id: string | null;
  starts_at: string;
  ends_at: string;
  time_zone: string;
  status: string;
  location_kind?: string | null;
}

export function transitionFromGoogle(
  before: AppointmentState,
  after: AppointmentState,
): "rescheduled" | "cancelled" | null {
  if (before.status !== "pending" && before.status !== "confirmed") return null;
  if (after.status === "cancelled") return "cancelled";
  const sameInstant = (a: string, b: string) => Date.parse(a) === Date.parse(b);
  if (!sameInstant(before.starts_at, after.starts_at) || !sameInstant(before.ends_at, after.ends_at)) {
    return "rescheduled";
  }
  return null;
}

export async function emitChangeFromGoogle(
  db: SupabaseClient,
  organizationId: string,
  before: AppointmentState,
  after: AppointmentState,
): Promise<void> {
  const transition = transitionFromGoogle(before, after);
  if (!transition) return;
  if (transition === "cancelled") {
    await afterSlotReleased({ organizationId, appointmentId: after.id, agora: new Date() });
  }
  const trigger = transitionTrigger(before.status as PreviousStatus, transition);
  if (!trigger) return;

  try {
    const { data: row } = await db
      .from("calendar_appointments")
      .select("event_type_id, title")
      .eq("organization_id", organizationId)
      .eq("id", after.id)
      .maybeSingle();
    const eventTypeId = (row as { event_type_id?: string | null } | null)?.event_type_id ?? null;
    const title = (row as { title?: string | null } | null)?.title ?? "";
    const { data: type } = eventTypeId
      ? await db
          .from("calendar_event_types")
          .select("slug, name")
          .eq("organization_id", organizationId)
          .eq("id", eventTypeId)
          .maybeSingle()
      : { data: null };
    const { data: links } = await db
      .from("crm_lead_links")
      .select("lead_id")
      .eq("organization_id", organizationId)
      .eq("target_kind", "appointment")
      .eq("target_id", after.id);

    const { error } = await db.rpc("emit_event", {
      p_organization_id: organizationId,
      p_event_type: trigger,
      p_entity_kind: ENTIDADE_DO_AGENDAMENTO,
      p_entity_id: after.id,
      p_payload: noticePayload({
        appointmentId: after.id,
        contactId: after.contact_id,
        transicao: transition,
        fuso: after.time_zone,
        nomeDoTipo: (type as { name?: string } | null)?.name ?? title,
        compromisso: {
          starts_at: after.starts_at,
          ends_at: after.ends_at,
          status: after.status,
          location_kind: after.location_kind ?? null,
          event_type_id: eventTypeId,
        },
        tipo: (type as { slug?: string; name?: string } | null) ?? null,
        leadIds: ((links ?? []) as Array<{ lead_id: string }>).map((l) => l.lead_id),
        autor: "google",
      }),
      p_metadata: { origem: "google_sync" },
    } as never);
    if (error) throw new Error(error.message);
  } catch (err) {
    logger.error("[agenda-google] mudança vinda do Google não virou evento", {
      organization_id: organizationId,
      appointment_id: after.id,
      gatilho: trigger,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
