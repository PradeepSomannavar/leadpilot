import { z } from "zod";

import type { Db } from "@/lib/db";
import { instantFor, partsInTimeZone } from "@/lib/calendar/time-zone";
import { organizationTimeZone } from "@/lib/automation/cron-de-data";
import type { RecurrenceRule } from "@/lib/tasks/types";

export const DAYS_OF_WEEK = [0, 1, 2, 3, 4, 5, 6] as const;

export const recurrenceRuleSchema = z.object({
  dias: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  hora: z.number().int().min(0).max(23),
  ativa: z.boolean().optional(),
});

export function ruleToSave(rule: RecurrenceRule): {
  dias: number[];
  hora: number;
  ativa: boolean;
} {
  return { dias: [...rule.dias], hora: rule.hora, ativa: rule.ativa };
}

function numberWhole(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

export function normalizeRule(raw: unknown): RecurrenceRule | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const objectLocal = raw as Record<string, unknown>;

  const time = numberWhole(objectLocal.hora);
  if (time === null || time < 0 || time > 23) return null;

  const list = Array.isArray(objectLocal.dias) ? objectLocal.dias : [];
  const days = [
    ...new Set(
      list
        .map((day) => numberWhole(day))
        .filter((dayLocal): dayLocal is number => dayLocal !== null && dayLocal >= 0 && dayLocal <= 6),
    ),
  ].sort((a, b) => a - b);
  if (days.length === 0) return null;

  const active = objectLocal.ativa !== false;

  return { dias: days, hora: time, ativa: active };
}

export function nextOccurrence(
  ruleLocal: RecurrenceRule,
  now: Date,
  timezoneLocal: string,
): Date | null {
  if (!ruleLocal.ativa) return null;

  const today = partsInTimeZone(now, timezoneLocal);
  for (let advance = 0; advance <= 7; advance += 1) {
    const dayLocal2 = new Date(Date.UTC(today.ano, today.mes - 1, today.dia + advance));
    if (!ruleLocal.dias.includes(dayLocal2.getUTCDay())) continue;

    const candidate = instantFor(
      { ano: dayLocal2.getUTCFullYear(), mes: dayLocal2.getUTCMonth() + 1, dia: dayLocal2.getUTCDate(), hora: ruleLocal.hora },
      timezoneLocal,
    );
    if (candidate.getTime() > now.getTime()) return candidate;
  }
  return null;
}

export interface DatabaseSeries {
  id: string;
  organization_id: string;
  timezone: string | null;
  recurrence: unknown;
}

export interface OccurrenceToResolve {
  serie: DatabaseSeries;
  quando: Date;
}

export function occurrencesToResolve(
  series: readonly DatabaseSeries[],
  nowLocal: Date,
  timezoneOf: (timezone: string | null) => string = organizationTimeZone,
): OccurrenceToResolve[] {
  const resolvedItems: OccurrenceToResolve[] = [];
  for (const seriesLocal of series) {
    const ruleLocal2 = normalizeRule(seriesLocal.recurrence);
    if (!ruleLocal2 || !ruleLocal2.ativa) continue;

    let when: Date | null = null;
    try {
      when = nextOccurrence(ruleLocal2, nowLocal, timezoneOf(seriesLocal.timezone));
    } catch {
      continue;
    }
    if (when) resolvedItems.push({ serie: seriesLocal, quando: when });
  }
  return resolvedItems;
}

export const BATCH_SIZE = 200;

async function readSeries(entry: Db, nowLocal2: Date): Promise<DatabaseSeries[]> {
  return entry.query<DatabaseSeries>(
    `select t.id, t.organization_id, o.timezone, t.recurrence
       from public.crm_tasks t
       join public.organizations o on o.id = t.organization_id
      where t.recurrence is not null
        and t.recurrence_source_id is null
        and not exists (
          select 1
            from public.crm_tasks ocorrencia
           where (ocorrencia.id = t.id or ocorrencia.recurrence_source_id = t.id)
             and ocorrencia.due_date > $1::timestamptz
        )
      order by t.created_at
      limit $2`,
    [nowLocal2.toISOString(), BATCH_SIZE],
  );
}

const INSERT_OCCURRENCE = `
  insert into public.crm_tasks (
    organization_id, title, description, due_date, priority, status,
    lead_id, contact_id, demanda_id, assigned_to, created_by, recurrence_source_id
  )
  select t.organization_id, t.title, t.description, $2::timestamptz, t.priority, 'pending',
         t.lead_id, t.contact_id, t.demanda_id, t.assigned_to, t.created_by, t.id
    from public.crm_tasks t
   where t.id = $1
     and t.recurrence is not null
  on conflict (recurrence_source_id, due_date)
    where recurrence_source_id is not null and due_date is not null
  do nothing
  returning id
`;

export interface GenerationResult {
  series: number;
  criadas: number;
  ja_existiam: number;
}

export async function generateOccurrences(
  entryLocal: Db,
  nowLocal3: Date = new Date(),
  inactiveOrganizations: ReadonlySet<string> = new Set(),
): Promise<GenerationResult> {
  const series = await readSeries(entryLocal, nowLocal3);

  let createdItems = 0;
  let alreadyExisted = 0;
  for (const seriesLocal2 of series) {
    if (inactiveOrganizations.has(seriesLocal2.organization_id)) continue;

    const [resolved] = occurrencesToResolve([seriesLocal2], nowLocal3);
    if (!resolved) continue;

    const rows = await entryLocal.query<{ id: string }>(INSERT_OCCURRENCE, [
      seriesLocal2.id,
      resolved.quando.toISOString(),
    ]);
    if (rows.length > 0) createdItems += 1;
    else alreadyExisted += 1;
  }

  return { series: series.length, criadas: createdItems, ja_existiam: alreadyExisted };
}
