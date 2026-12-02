
import type pg from 'pg';

import type { PacingKnobs } from '../../pacing/defaults';
import { janelaDeEnvioAberta, proximaAberturaDaJanela } from '../../pacing/engine';
import { loadChannelKnobs } from '../../pacing/store';
import { CANAL_DO_JOB_SQL as CANAL_DO_JOB, type Queryable } from '../../queue/queue';


export const SESSION_HEALTHY_STATUS = 'WORKING';

export const SESSION_ESCALATION_STATUSES = ['SCAN_QR_CODE', 'FAILED'] as const;


const SEND_JOB_KINDS = ['inbound_turn', 'followup_turn'] as const;


const PROACTIVE_SEND_JOB_KIND = 'followup_turn';






const HELD_JOB_CHANNEL = `coalesce(j.payload->>'held_channel_session_id', j.payload->>'channel_session_id')`;


export const INTERVALO_ENTRE_RETIDOS_MS = 5 * 60_000;


export function espacarRetidos(
  dueItems: Date[],
  now: Date,
  knobs: PacingKnobs,
  intervalMs: number = INTERVALO_ENTRE_RETIDOS_MS,
): Date[] {
  let available = now.getTime();
  return dueItems.map((due) => {
    let when = new Date(Math.max(due.getTime(), available));
    if (!janelaDeEnvioAberta(when, knobs)) {
      when = proximaAberturaDaJanela(when, knobs, false, () => 0);
    }
    available = when.getTime() + intervalMs;
    return when;
  });
}

interface ReleasedJob {
  id: string;
  organization_id: string;
  kind: string;
  canal: string;

  run_after: Date | number;
  agora: Date;
}


async function spaceReleased(db: Queryable, released: ReleasedJob[]): Promise<void> {
  const byChannel = new Map<string, Array<{ id: string; devido: Date }>>();
  for (const job of released) {
    if (job.kind !== PROACTIVE_SEND_JOB_KIND || !(job.run_after instanceof Date)) continue;
    const key = `${job.organization_id}:${job.canal}`;
    byChannel.set(key, [...(byChannel.get(key) ?? []), { id: job.id, devido: job.run_after }]);
  }
  const ids: string[] = [];
  const when: string[] = [];
  for (const [key, jobs] of byChannel) {
    const [org, channel] = key.split(':') as [string, string];
    jobs.sort((a, b) => a.devido.getTime() - b.devido.getTime() || a.id.localeCompare(b.id));
    const { knobs } = await loadChannelKnobs(db, org, channel);
    const calendar = espacarRetidos(jobs.map((j) => j.devido), released[0]!.agora, knobs);
    jobs.forEach((job, i) => {
      const at = calendar[i]!;
      if (at.getTime() === job.devido.getTime()) return;
      ids.push(job.id);
      when.push(at.toISOString());
    });
  }
  if (ids.length === 0) return;
  await db.query(
    `update job_queue j set run_after = x.at
     from unnest($1::uuid[], $2::timestamptz[]) as x(id, at)
     where j.id = x.id`,
    [ids, when],
  );
}


export async function enforceHolds(harness: pg.Pool): Promise<{ held: number; released: number }> {
  const hold = await harness.query(
    `update job_queue j
     set payload = jsonb_set(j.payload, '{held_run_after}', to_jsonb(j.run_after))
                   || jsonb_build_object('held_channel_session_id', s.id::text),
         run_after = 'infinity'
     from channel_sessions s
     left join channel_session_health h
       on h.organization_id = s.organization_id and h.channel_session_id = s.id
     where (
             s.status <> $1
             or (
               coalesce(h.health_hold_active, false)
               and (h.health_hold_reason is distinct from 'go_live' or j.kind = $3)
             )
           )
       and j.organization_id = s.organization_id
       and j.status = 'pending'
       and j.kind = any($2::text[])
       and ${CANAL_DO_JOB} = s.id::text
       and not (j.payload ? 'held_run_after')`,
    [SESSION_HEALTHY_STATUS, [...SEND_JOB_KINDS], PROACTIVE_SEND_JOB_KIND],
  );


  const client = await harness.connect();


  let transactionError: Error | undefined;
  try {
    await client.query('begin');
    const release = await client.query<ReleasedJob>(
      `update job_queue j
       set run_after = (j.payload->>'held_run_after')::timestamptz,
           payload = j.payload - 'held_run_after' - 'held_channel_session_id'
       from channel_sessions s
       left join channel_session_health h
         on h.organization_id = s.organization_id and h.channel_session_id = s.id
       where s.status = $1
         and (
           not coalesce(h.health_hold_active, false)
           or (h.health_hold_reason = 'go_live' and j.kind is distinct from $2)
         )
         and j.organization_id = s.organization_id
         and j.status = 'pending'
         and j.payload ? 'held_run_after'
         and ${HELD_JOB_CHANNEL} = s.id::text
       returning j.id, j.organization_id, j.kind, s.id::text as canal, j.run_after, now() as agora`,
      [SESSION_HEALTHY_STATUS, PROACTIVE_SEND_JOB_KIND],
    );
    await spaceReleased(client, release.rows);
    await client.query('commit');
    return { held: hold.rowCount ?? 0, released: release.rowCount ?? 0 };
  } catch (err) {
    transactionError = err instanceof Error ? err : new Error(String(err));
    try {
      await client.query('rollback');
    } catch (rollbackErr) {
      throw new AggregateError([err, rollbackErr], 'rollback failed while releasing held jobs');
    }
    throw err;
  } finally {
    client.release(transactionError);
  }
}


export interface SessionHealthMetric {
  organization_id: string;
  channel_session_id: string;
  status: string;

  seconds_in_status: number;

  held_jobs: number;
}

export async function sessionHealthMetrics(db: Queryable): Promise<SessionHealthMetric[]> {
  const { rows } = await db.query<SessionHealthMetric>(
    `select s.organization_id,
            s.id as channel_session_id,
            s.status,
            extract(epoch from (now() - s.updated_at))::int as seconds_in_status,
            (select count(*)::int from job_queue j
              where j.organization_id = s.organization_id
                and j.status = 'pending'
                and j.payload ? 'held_run_after'
                and ${HELD_JOB_CHANNEL} = s.id::text) as held_jobs
     from channel_sessions s
     order by s.updated_at desc
     limit 50`,
  );
  return rows;
}
