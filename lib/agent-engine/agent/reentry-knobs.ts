
import type pg from 'pg';
import { z } from 'zod';



export const reentryKnobsSchema = z
  .object({

    follow_up_window_hours: z.number().positive(),

    enabled_segments: z.array(z.string()),
  })
  .strict();
export type ReentryKnobs = z.infer<typeof reentryKnobsSchema>;

export interface ReentryKnobVersionRow {
  id: string;
  organization_id: string;
  knobs: ReentryKnobs;
  created_at: Date;
}


export async function insertReentryKnobVersion(
  db: pg.Pool,
  input: { tenantId: string; knobs: ReentryKnobs },
): Promise<ReentryKnobVersionRow> {
  const knobs = reentryKnobsSchema.parse(input.knobs);
  const { rows } = await db.query<ReentryKnobVersionRow>(
    `insert into reentry_knob_versions (organization_id, knobs)
     values ($1, $2)
     returning *`,
    [input.tenantId, JSON.stringify(knobs)],
  );
  const row = rows[0];
  if (row === undefined) {
    throw new Error('insert em reentry_knob_versions não devolveu linha');
  }
  return row;
}


/**
 * Move o ponteiro do tenant para uma versão — é O deploy e O rollback (segundos, sem
 * restart). O tenant vem DA VERSÃO no próprio SQL (fonte confiável):
 */
export async function setReentryKnobPointer(
  db: pg.Pool,
  input: { tenantId: string; versionId: string },
): Promise<void> {
  const { rowCount } = await db.query(
    `insert into reentry_knob_pointers (organization_id, version_id)
     select v.organization_id, v.id
     from reentry_knob_versions v
     where v.id = $1 and v.organization_id = $2
     on conflict (organization_id) do update
       set version_id = excluded.version_id, updated_at = now()`,
    [input.versionId, input.tenantId],
  );
  if (rowCount === 0) {
    throw new Error('re-entry knobs version not found for the tenant — pointer not moved');
  }
}


export async function loadReentryKnobs(
  db: pg.Pool,
  tenantId: string,
): Promise<{ versionId: string; knobs: ReentryKnobs } | null> {
  const { rows } = await db.query<{ version_id: string; knobs: ReentryKnobs }>(
    `select v.id as version_id, v.knobs
     from reentry_knob_pointers p
     join reentry_knob_versions v on v.id = p.version_id
     where p.organization_id = $1`,
    [tenantId],
  );
  const row = rows[0];
  if (row === undefined) {
    return null;
  }
  return { versionId: row.version_id, knobs: reentryKnobsSchema.parse(row.knobs) };
}
