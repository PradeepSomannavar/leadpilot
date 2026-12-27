import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { readContactsWithLiveEnrollment } from "@/lib/followup/enrollment-live";




export const BOOKED_STATUSES = ["pending", "confirmed"] as const;


export const MAX_TIME_SLOTS = 50;


export type BookedSlot = { starts_at: string; tipo: string | null };

export type ContactFacts = {

  agora: string;

  inscricao_viva: boolean | null;

  horarios: BookedSlot[] | null;
};

type CalendarRow = {
  starts_at: string;
  calendar_event_types?: { name?: string | null } | Array<{ name?: string | null }> | null;
};


function nameOfType(row: CalendarRow): string | null {
  const embedded = Array.isArray(row.calendar_event_types)
    ? row.calendar_event_types[0]
    : row.calendar_event_types;
  const name = embedded?.name;
  return typeof name === "string" && name.trim() !== "" ? name : null;
}


export async function loadContactFacts(
  admin: SupabaseClient,
  organizationId: string,
  contactId: string,
  options: { agora?: Date } = {},
): Promise<ContactFacts> {
  const now = (options.agora ?? new Date()).toISOString();

  const [enrollment, hours] = await Promise.all([
    readContactsWithLiveEnrollment(admin, organizationId, [contactId]).then(
      (live) => live.has(contactId),
      (errorLocal: unknown) => {
        logger.warn("[automation.fatos] não foi possível ler a inscrição viva do contato", {
          organization_id: organizationId,
          contact_id: contactId,
          error: errorLocal instanceof Error ? errorLocal.message : String(errorLocal),
        });
        return null;
      },
    ),
    readFutureTimes(admin, organizationId, contactId, now).catch((errorLocal: unknown) => {
      logger.warn("[automation.fatos] não foi possível ler a agenda do contato", {
        organization_id: organizationId,
        contact_id: contactId,
        error: errorLocal instanceof Error ? errorLocal.message : String(errorLocal),
      });
      return null;
    }),
  ]);

  return { agora: now, inscricao_viva: enrollment, horarios: hours };
}


async function readFutureTimes(
  admin: SupabaseClient,
  organizationId: string,
  contactId: string,
  now: string,
): Promise<BookedSlot[]> {
  const { data, error } = await admin
    .from("calendar_appointments")
    .select("starts_at, calendar_event_types(name)")
    .eq("organization_id", organizationId)
    .eq("contact_id", contactId)
    .in("status", [...BOOKED_STATUSES])
    .gte("starts_at", now)
    .order("starts_at", { ascending: true })
    .limit(MAX_TIME_SLOTS);
  if (error) throw new Error(error.message);
  return ((data ?? []) as CalendarRow[])
    .filter((row) => typeof row.starts_at === "string")
    .map((row) => ({ starts_at: row.starts_at, tipo: nameOfType(row) }));
}
