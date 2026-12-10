
import type pg from 'pg';

import { isoDateInTimeZone } from '@/lib/proposals/date-in-time-zone';
import { isUsableTimeZone } from '@/lib/time/time-zones';

export interface OrgMemoryEntry {
  id: string;
  title: string;
  body: string;

  valid_until: string | null;

  source?: string;
}

export interface LoadedOrgMemory {
  content: string | null;
  entries: OrgMemoryEntry[];
}


export function activeEntry(entry: { valid_until: string | null }, today: string): boolean {
  return entry.valid_until === null || entry.valid_until >= today;
}

export function activeEntries<T extends { valid_until: string | null }>(
  entries: readonly T[],
  todayLocal: string,
): T[] {
  return entries.filter((entry) => activeEntry(entry, todayLocal));
}

export async function loadOrgMemory(
  db: pg.Pool,
  tenantId: string,
  deps: { agora?: Date } = {},
): Promise<LoadedOrgMemory> {
  const { rows: docRows } = await db.query<{ content: string }>(
    `select v.content
     from org_memory_pointers p join org_memory_versions v on v.id = p.version_id
     where p.organization_id = $1`,
    [tenantId],
  );


  const { rows: entryRows } = await db.query<OrgMemoryEntry & { fuso: string | null }>(
    `select e.id, e.title, e.body, e.source,
            to_char(e.valid_until, 'YYYY-MM-DD') as valid_until,
            o.timezone as fuso
       from org_memory_entries e
       join organizations o on o.id = e.organization_id
      where e.organization_id = $1 and e.status = 'active'
      order by e.created_at asc, e.id asc`,
    [tenantId],
  );
  const todayLocal2 = isoDateInTimeZone(deps.agora ?? new Date(), isUsableTimeZone(entryRows[0]?.fuso));
  const entries = activeEntries(entryRows, todayLocal2).map(({ fuso: _timeZone, ...entry }) => entry);
  return { content: docRows[0]?.content ?? null, entries };
}


export function humanWrittenMemory(mem: LoadedOrgMemory): LoadedOrgMemory {
  return { ...mem, entries: mem.entries.filter((e) => e.source === 'manual' || e.source === 'flywheel') };
}


export function renderOrgMemory(mem: LoadedOrgMemory): string {
  if (mem.content === null && mem.entries.length === 0) return '';
  const parts: string[] = ['=== organization memory (rules and learnings — they apply to EVERY conversation) ==='];
  if (mem.content !== null) parts.push(mem.content.trim());
  if (mem.entries.length > 0) {
    parts.push('--- aprendizados ---');
    for (const e of mem.entries) parts.push(`- ${e.title}: ${e.body}`);
  }
  return parts.join('\n');
}


export function composeSystemPrompt(input: {
  playbookPrompt: string;
  orgMemoryBlock: string;
  skillIndex: string;
}): string {
  const blocks = [input.playbookPrompt];
  if (input.orgMemoryBlock !== '') blocks.push(input.orgMemoryBlock);
  if (input.skillIndex !== '') {
    blocks.push(
      `=== skills (index — the body loads in the turn when the situation triggers it) ===
${input.skillIndex}`,
    );
  }
  return blocks.join('\n\n');
}
