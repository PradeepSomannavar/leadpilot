

export interface CalendarTimes {

  ativo: boolean;

  fuso: string;

  livres: readonly string[];

  doContato: readonly string[];

  marcouNesteTurno: boolean;

  vetosAnteriores: number;
}

export interface MentionedTime {
  instante: number;
  rotulo: string;
}

const DM_DATE = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g;

const HOUR = /\b(\d{1,2})(?:h(\d{2})?|:(\d{2}))(?![\d/])/g;

const CONFIRMATION = [
  /\b(esta|ficou|foi|fica|segue|estao|ficaram)\s+(confirmad|agendad|marcad|reservad|garantid)[oa]s?\b/,
  /\b(confirmad|agendad|marcad|reservad)[oa]s?\s*(com sucesso|para voce|pra voce)\b/,
  /\b(agendamento|consulta|teleconsulta|reserva)\s+(confirmad|feit|realizad)[oa]\b/,
];
const NEGATION = /\b(nao|ainda nao|sem)\s+(\w+\s+){0,2}$/;

function unaccented(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}


function timezoneOffset(instant: number, timezone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(instant));
  const v = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(v('year'), v('month') - 1, v('day'), v('hour'), v('minute'), v('second'));
  return asUtc - instant;
}


export function localInstant(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timezone: string,
): number {
  const naive = Date.UTC(year, month - 1, day, hour, minute);
  let t = naive - timezoneOffset(naive, timezone);
  t = naive - timezoneOffset(t, timezone);
  return t;
}

function localYear(instant: number, timezone: string): { ano: number; mes: number; dia: number } {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(instant))
    .split('-')
    .map(Number);
  return { ano: p[0] ?? 1970, mes: p[1] ?? 1, dia: p[2] ?? 1 };
}


export function mentionedTimes(body: string, now: Date, timezone: string): MentionedTime[] {
  const today = localYear(now.getTime(), timezone);
  const dates = [...body.matchAll(DM_DATE)]
    .map((m) => {
      const day = Number(m[1]);
      const month = Number(m[2]);
      if (!(day >= 1 && day <= 31 && month >= 1 && month <= 12)) return null;
      let year = m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : today.ano;

      if (!m[3] && (month < today.mes - 2 || (month === today.mes - 2 && day < today.dia))) year += 1;
      return { pos: m.index ?? 0, fim: (m.index ?? 0) + m[0].length, dia: day, mes: month, ano: year };
    })
    .filter((d): d is NonNullable<typeof d> => d !== null);
  if (dates.length === 0) return [];

  const out: MentionedTime[] = [];
  for (const h of body.matchAll(HOUR)) {
    const pos = h.index ?? 0;
    if (dates.some((d) => pos >= d.pos && pos < d.fim)) continue;
    const hour = Number(h[1]);
    const minute = Number(h[2] ?? h[3] ?? 0);
    if (hour > 23 || minute > 59) continue;
    const before = dates.filter((d) => d.pos < pos);
    const target = before.length > 0 ? before[before.length - 1] : dates.length === 1 ? dates[0] : undefined;
    if (!target) continue;
    out.push({
      instante: localInstant(target.ano, target.mes, target.dia, hour, minute, timezone),
      rotulo: `${String(target.dia).padStart(2, '0')}/${String(target.mes).padStart(2, '0')} ${hour}h${minute ? String(minute).padStart(2, '0') : ''}`,
    });
  }
  return out;
}

export function claimsBooking(body: string): boolean {
  const b = unaccented(body);
  return CONFIRMATION.some((re) => {
    const m = re.exec(b);
    if (!m) return false;
    return !NEGATION.test(b.slice(Math.max(0, (m.index ?? 0) - 20), m.index));
  });
}

function minute(iso: string): number | null {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : Math.floor(t / 60_000);
}

export type AppointmentTimeVerdict =
  | { pass: true }
  | { pass: false; code: 'agenda_confirmou_sem_marcar' | 'horario_sem_fonte'; reason: string };

const TEAM_OUTPUT =
  "Don't write any day or time in this message and don't say it's booked. Say \"I'll ask the team to finish it and they'll get back to you here.\" and call the tool to hand over to a human.";

export function evaluateAppointmentTimes(body: string, now: Date, h: CalendarTimes | undefined): AppointmentTimeVerdict {
  if (h === undefined || !h.ativo) return { pass: true };
  const cited = mentionedTimes(body, now, h.fuso);
  const fromContact = new Set(h.doContato.map(minute).filter((m): m is number => m !== null));
  const availableItems = new Set(h.livres.map(minute).filter((m): m is number => m !== null));
  const escalate = h.vetosAnteriores >= 2;

  if (claimsBooking(body) && !h.marcouNesteTurno) {

    const onExisting =
      cited.length > 0
        ? cited.every((c) => fromContact.has(Math.floor(c.instante / 60_000)))
        : fromContact.size > 0;
    if (!onExisting) {
      return {
        pass: false,
        code: 'agenda_confirmou_sem_marcar',
        reason: escalate
          ? TEAM_OUTPUT
          : "You wrote that the appointment is booked/confirmed, but crm_book_appointment did NOT save anything this turn. Nothing was booked. If you already have the patient's details, call crm_find_free_slots for the chosen day and then crm_book_appointment, and only then confirm. If details are missing, ask for them without saying it's booked.",
      };
    }
  }

  const withoutSource = cited.filter((c) => {
    const m = Math.floor(c.instante / 60_000);
    return !availableItems.has(m) && !fromContact.has(m);
  });
  if (withoutSource.length === 0) return { pass: true };
  const list = [...new Set(withoutSource.map((c) => c.rotulo))].slice(0, 12).join(', ');
  return {
    pass: false,
    code: 'horario_sem_fonte',
    reason: escalate
      ? TEAM_OUTPUT
      : `These times did NOT come from the calendar this turn (crm_find_free_slots or the \`horarios\` list from the booking attempt): ${list}. They may be taken. For each day you'll mention, call crm_find_free_slots with \`dia\` (YYYY-MM-DD) and limit 50, and write ONLY the times that come back in the response. Don't complete the list from memory.`,
  };
}


function resultTop(result: unknown): Record<string, unknown> | null {
  let r: unknown = result;
  if (typeof r === 'string') {
    try {
      r = JSON.parse(r);
    } catch {
      return null;
    }
  }
  if (r === null || typeof r !== 'object' || Array.isArray(r)) return null;
  const content = (r as { content?: unknown }).content;
  if (Array.isArray(content)) {
    const text = content.find(
      (c): c is { text: string } => typeof (c as { text?: unknown } | null)?.text === 'string',
    );
    return text ? resultTop(text.text) : null;
  }
  return r as Record<string, unknown>;
}

function validInstant(v: unknown): v is string {
  return typeof v === 'string' && !Number.isNaN(Date.parse(v));
}

export interface CollectedToolEvidence {

  livres: string[];

  marcados: string[];
  marcou: boolean;
  fuso: string | null;
}


export function collectToolEvidence(result: unknown): CollectedToolEvidence {
  const top = resultTop(result);
  if (top === null) return { livres: [], marcados: [], marcou: false, fuso: null };
  const times: unknown[] = Array.isArray(top.horarios) ? top.horarios : [];
  const availableItems = times
    .filter((h): h is Record<string, unknown> => typeof h === 'object' && h !== null)
    .filter((h) => h.disponivel !== false)
    .map((h) => h.inicio)
    .filter(validInstant);
  const booked = bookedSuccessfully(top);
  const appointment =
    typeof top.compromisso === 'object' && top.compromisso !== null
      ? (top.compromisso as Record<string, unknown>)
      : {};
  const marked = booked
    ? [appointment.starts_at, top.new_starts_at, top.starts_at].filter(validInstant)
    : [];
  const timezone = typeof top.fuso_da_regra === 'string' && top.fuso_da_regra ? top.fuso_da_regra : null;
  return { livres: availableItems, marcados: marked, marcou: booked, fuso: timezone };
}


export function bookedSuccessfully(result: unknown): boolean {
  let r: unknown = result;
  if (typeof r === 'string') {
    try {
      r = JSON.parse(r);
    } catch {
      return false;
    }
  }
  if (r === null || typeof r !== 'object') return false;
  const o = r as Record<string, unknown>;
  if (o.marcado === false || o.remarcado === false || o.ok === false) return false;
  return o.marcado === true || o.remarcado === true || (typeof o.compromisso === 'object' && o.compromisso !== null);
}
