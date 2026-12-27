
import type { Queryable } from "../queue/queue";
import { localIsoWithOffset, localLabel } from "@/lib/time/now";
import { DEFAULT_TIME_ZONE, validTimeZone } from "@/lib/time/time-zones";
import { locationLabel } from "@/lib/calendar/locais";

export interface ContactAppointment {
  id: string;
  title: string | null;
  starts_at: string | Date;
  ends_at: string | Date | null;
  time_zone?: string;
  status: string;
  meeting_state?: string;
  meeting_url?: string | null;
  location_kind?: string | null;
  location_details?: string | null;
}


export const MAX_APPOINTMENTS_IN_BLOCK = 5;


export async function contactAppointments(
  db: Queryable,
  organizationId: string,
  contactId: string,
  now: Date,
): Promise<ContactAppointment[]> {
  const { rows } = await db.query<ContactAppointment>(
    `select id, title, starts_at, ends_at, time_zone, status, meeting_state, meeting_url,
            location_kind, location_details
       from calendar_appointments
      where organization_id = $1
        and contact_id = $2
        and status <> 'cancelled'
        and ends_at >= $3
      order by starts_at
      limit $4`,
    [organizationId, contactId, now.toISOString(), MAX_APPOINTMENTS_IN_BLOCK + 1],
  );
  return rows;
}


export function renderAppointments(rowsLocal: readonly ContactAppointment[]): string {
  if (rowsLocal.length === 0) return "";

  const fit = rowsLocal.slice(0, MAX_APPOINTMENTS_IN_BLOCK);
  const truncated = rowsLocal.length > MAX_APPOINTMENTS_IN_BLOCK;

  const items = fit.map((c) => {
    const titleLocal = (c.title ?? "").trim() || "compromisso";
    const timeZone = c.time_zone && validTimeZone(c.time_zone) ? c.time_zone : DEFAULT_TIME_ZONE;
    const start = new Date(c.starts_at);
    const end = c.ends_at ? ` até ${localIsoWithOffset(new Date(c.ends_at), timeZone)}` : "";

    const local = locationLabel(c.location_kind, c.location_details);

    return `- ${localLabel(start, timeZone)} (${timeZone}; início: ${localIsoWithOffset(start, timeZone)})${end} — ${titleLocal} (${c.status})${local ? ` — ${local}` : ""}${c.meeting_state === "ready" && c.meeting_url ? ` — meeting link: ${c.meeting_url}` : c.meeting_state === "pending" ? " — link still being created" : c.meeting_state === "failed" ? " — link unavailable; the team needs to check" : ""}`;
  });



  if (truncated) {
    items.push(
      `- (there are more appointments besides these ${MAX_APPOINTMENTS_IN_BLOCK}. DON'T say this is the complete list — check with crm_list_appointments if you need to.)`,
    );
  }
  return items.join("\n");
}

export async function buildAppointmentsBlock(
  db: Queryable,
  organizationId: string,
  contactId: string,
  nowLocal: Date,
): Promise<string> {
  return renderAppointments(await contactAppointments(db, organizationId, contactId, nowLocal));
}
