

import { queueControls, conversationWait, currentSilence, CLOSED_STATUSES } from "@/lib/inbox/command-of-the-conversation";
import { startOfDay } from "@/lib/notifications/sale-push";
import { isoDateInTimeZone } from "@/lib/proposals/date-in-time-zone";

export interface DashboardConversation {
  id: string;
  status: string;
  comando_da_conversa?: string | null;
  created_at: string;
  last_inbound_at: string | null;
  last_outbound_at: string | null;
  last_message_at: string | null;
  awaiting_since: string | null;
  service_closed_at?: string | null;
  status_changed_at?: string | null;
  bot_silenced_until?: string | null;
  is_group?: boolean | null;
  contacts?: { force_human?: boolean | null; is_blocked?: boolean | null } | null;
}

export interface DashboardColumns<C extends DashboardConversation> {
  aguardando: Array<C & { esperandoDesde: string }>;
  emAtendimento: C[];
  atendidosHoje: C[];
}

const ms = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : Number.NaN);


export function dashboardQueries({
  numero: number,
  automaticoDaOrg: automaticOfOrg,
  fuso: timezone,
  agora: now = new Date(),
}: {
  numero: string;
  automaticoDaOrg: boolean | undefined;
  fuso: string | null | undefined;
  agora?: Date;
}) {
  const filterNumber = number ? `&channel_session_id=${number}` : "";
  const since = encodeURIComponent(startOfDay(now, timezone).toISOString());
  return {
    abertas: `/api/v1/conversations?exclude_finished=true&limit=100${filterNumber}`,
    fila: `/api/v1/conversations?comando=${queueControls(automaticOfOrg).join(",")}&limit=100${filterNumber}`,
    encerradas: `/api/v1/conversations?status=closed&closed_since=${since}&limit=100${filterNumber}`,
  };
}


export function customerSpokeLast(c: DashboardConversation): boolean {
  const entry = ms(c.last_inbound_at);
  if (Number.isNaN(entry)) return false;
  const output = ms(c.last_outbound_at);
  return Number.isNaN(output) || entry > output;
}


export function waitingSince(c: DashboardConversation): string {
  const output = ms(c.last_outbound_at);
  if (c.awaiting_since && (Number.isNaN(output) || ms(c.awaiting_since) > output)) return c.awaiting_since;
  return c.last_inbound_at as string;
}


function waitOnePerson(c: DashboardConversation, now: Date): boolean {
  if (c.comando_da_conversa !== "aguardando") return false;
  if (c.is_group || c.contacts?.force_human || c.contacts?.is_blocked) return true;
  return c.bot_silenced_until == null || currentSilence(c.bot_silenced_until, now).duravel;
}


export function automationInControl(c: DashboardConversation, automaticOfOrg: boolean | undefined): boolean {
  return automaticOfOrg === true && c.comando_da_conversa === "automatico";
}

export function buildColumns<C extends DashboardConversation>(
  conversations: C[],
  timezone: string | null | undefined,
  now = new Date(),
): DashboardColumns<C> {
  const waiting: Array<C & { esperandoDesde: string }> = [];
  const inService: C[] = [];
  const servedToday: C[] = [];
  const today = isoDateInTimeZone(now, timezone ?? "");

  for (const c of new Map(conversations.map((conversation) => [conversation.id, conversation])).values()) {
    if (CLOSED_STATUSES.has(c.status)) {
      const closed = c.service_closed_at ?? c.status_changed_at;
      if (c.status === "closed" && closed && isoDateInTimeZone(new Date(closed), timezone ?? "") === today) {
        servedToday.push(c);
      }
    } else if (waitOnePerson(c, now)) {
      waiting.push({ ...c, esperandoDesde: conversationWait(c) ?? c.created_at });
    } else if (customerSpokeLast(c)) {
      waiting.push({ ...c, esperandoDesde: waitingSince(c) });
    } else {
      inService.push(c);
    }
  }
  waiting.sort((a, b) => ms(a.esperandoDesde) - ms(b.esperandoDesde));
  const recentFirst = (a: C, b: C) => (ms(b.last_message_at) || 0) - (ms(a.last_message_at) || 0);
  inService.sort(recentFirst);
  servedToday.sort((a, b) => ms(b.service_closed_at ?? b.status_changed_at) - ms(a.service_closed_at ?? a.status_changed_at));
  return { aguardando: waiting, emAtendimento: inService, atendidosHoje: servedToday };
}


export function howLongAgo(iso: string, now = new Date()): string {
  const min = Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return h < 48 ? `${h} h` : `${Math.floor(h / 24)} d`;
}
