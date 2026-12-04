
import type { Queryable } from "../queue/queue";
import { isoLocalComOffset, rotuloLocal } from "@/lib/tempo/agora";
import { FUSO_PADRAO, fusoValido } from "@/lib/tempo/fusos";
import { locationLabel } from "@/lib/agenda/locais";

export interface CompromissoDoContato {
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


export const MAXIMO_DE_COMPROMISSOS_NO_BLOCO = 5;


export async function compromissosDoContato(
  db: Queryable,
  organizationId: string,
  contactId: string,
  now: Date,
): Promise<CompromissoDoContato[]> {
  const { rows } = await db.query<CompromissoDoContato>(
    `select id, title, starts_at, ends_at, time_zone, status, meeting_state, meeting_url,
            location_kind, location_details
       from calendar_appointments
      where organization_id = $1
        and contact_id = $2
        and status <> 'cancelled'
        and ends_at >= $3
      order by starts_at
      limit $4`,
    [organizationId, contactId, now.toISOString(), MAXIMO_DE_COMPROMISSOS_NO_BLOCO + 1],
  );
  return rows;
}


export function renderCompromissos(rowsLocal: readonly CompromissoDoContato[]): string {
  if (rowsLocal.length === 0) return "";

  const fit = rowsLocal.slice(0, MAXIMO_DE_COMPROMISSOS_NO_BLOCO);
  const truncated = rowsLocal.length > MAXIMO_DE_COMPROMISSOS_NO_BLOCO;

  const items = fit.map((c) => {
    const titleLocal = (c.title ?? "").trim() || "compromisso";
    const timeZone = c.time_zone && fusoValido(c.time_zone) ? c.time_zone : FUSO_PADRAO;
    const start = new Date(c.starts_at);
    const end = c.ends_at ? ` até ${isoLocalComOffset(new Date(c.ends_at), timeZone)}` : "";

    const local = locationLabel(c.location_kind, c.location_details);

    return `- ${rotuloLocal(start, timeZone)} (${timeZone}; início: ${isoLocalComOffset(start, timeZone)})${end} — ${titleLocal} (${c.status})${local ? ` — ${local}` : ""}${c.meeting_state === "ready" && c.meeting_url ? ` — meeting link: ${c.meeting_url}` : c.meeting_state === "pending" ? " — link still being created" : c.meeting_state === "failed" ? " — link unavailable; the team needs to check" : ""}`;
  });



  if (truncated) {
    items.push(
      `- (there are more appointments besides these ${MAXIMO_DE_COMPROMISSOS_NO_BLOCO}. DON'T say this is the complete list — check with crm_list_appointments if you need to.)`,
    );
  }
  return items.join("\n");
}

export async function buildCompromissosBlock(
  db: Queryable,
  organizationId: string,
  contactId: string,
  nowLocal: Date,
): Promise<string> {
  return renderCompromissos(await compromissosDoContato(db, organizationId, contactId, nowLocal));
}
