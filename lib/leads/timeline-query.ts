import type { createClient } from "@/lib/supabase/server";
import type { TimelineItem, TimelineItemView } from "@/lib/types/contacts";


export const TIMELINE_COL_LIST = [
  "id",
  "organization_id",
  "lead_id",
  "contact_id",
  "source_module",
  "source_id",
  "type",
  "payload",
  "metadata",
  "performed_at",
  "performed_by_user_id",
  "actor_kind",
  "actor_agent_id",
  "reason",
  "evidence",
] as const satisfies readonly (keyof TimelineItem)[];


type RequestedColumns = (typeof TIMELINE_COL_LIST)[number];
type Missing = Exclude<keyof TimelineItem, RequestedColumns>;
const _everyTypeFieldInSelect: Missing extends never
  ? true
  : ["TIMELINE_COL_LIST não pede estes campos de TimelineItem:", Missing] = true;
void _everyTypeFieldInSelect;

export const TIMELINE_COLS = TIMELINE_COL_LIST.join(", ");

export interface Cursor {
  performed_at: string;
  id: string;
}

export function encodeCursor(c: Cursor): string {
  return Buffer.from(JSON.stringify(c), "utf8").toString("base64url");
}
export function decodeCursor(raw: string): Cursor | null {
  try {
    const json = Buffer.from(raw, "base64url").toString("utf8");
    const parsed = JSON.parse(json) as Cursor;
    if (typeof parsed.id !== "string" || typeof parsed.performed_at !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}


export function eixoDoDossie(leadId: string, contactId: string | null): string | null {
  if (!contactId) return null;
  return `lead_id.eq.${leadId},and(contact_id.eq.${contactId},lead_id.is.null)`;
}


function withOrganization(orgId: string, condition: string): string {
  return `and(organization_id.eq.${orgId},${condition})`;
}


export function filtroDaPagina(orgId: string, leadId: string, contactId: string | null): string {
  const axis = eixoDoDossie(leadId, contactId);
  return withOrganization(orgId, axis ? `or(${axis})` : `lead_id.eq.${leadId}`);
}


export function filtroDoCursor(orgId: string, cursor: Cursor): string {
  const afterOfLast = `or(performed_at.lt.${cursor.performed_at},and(performed_at.eq.${cursor.performed_at},id.lt.${cursor.id}))`;
  return withOrganization(orgId, afterOfLast);
}


export async function comNomeDoAtor(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  rows: TimelineItem[],
): Promise<TimelineItemView[]> {
  const agentIds = [...new Set(rows.map((r) => r.actor_agent_id).filter((v): v is string => !!v))];
  const userIds = [...new Set(rows.map((r) => r.performed_by_user_id).filter((v): v is string => !!v))];

  const nameAgent = new Map<string, string>();
  if (agentIds.length > 0) {
    const { data } = await supabase.from("ai_agents").select("id, name").in("id", agentIds);
    for (const a of (data ?? []) as Array<{ id: string; name: string }>) nameAgent.set(a.id, a.name);
  }

  const nameUser = new Map<string, string>();
  if (userIds.length > 0) {


    const { nomesDosAtendentes: namesOfAttendants } = await import("@/lib/users/nome-do-atendente");
    for (const [id, name] of await namesOfAttendants(orgId, userIds)) {
      if (typeof name === "string" && name.trim() !== "") nameUser.set(id, name);
    }
  }

  return rows.map((r) => ({
    ...r,
    actor_agent_name: r.actor_agent_id ? (nameAgent.get(r.actor_agent_id) ?? null) : null,
    actor_user_name: r.performed_by_user_id
      ? (nameUser.get(r.performed_by_user_id) ?? null)
      : null,
  }));
}
