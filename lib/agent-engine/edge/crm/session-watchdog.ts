/** Saúde da sessão WAHA pós-fusão. O watchdog de restart (admin-plane) é Fase 4; */
import type pg from 'pg';

import type { PacingKnobs } from '../../pacing/defaults';
import { janelaDeEnvioAberta, proximaAberturaDaJanela } from '../../pacing/engine';
import { loadChannelKnobs } from '../../pacing/store';
import { CANAL_DO_JOB_SQL as CANAL_DO_JOB, type Queryable } from '../../queue/queue';

/** Status do WAHA em que a sessão consegue enviar (uppercase — contrato do CRM). */
export const SESSION_HEALTHY_STATUS = 'WORKING';

export const SESSION_ESCALATION_STATUSES = ['SCAN_QR_CODE', 'FAILED'] as const;

/** Job kinds que ENVIAM (retidos sob hold de sessão/saúde). */
const SEND_JOB_KINDS = ['inbound_turn', 'followup_turn'] as const;

/**
 * O envio que o NEGÓCIO inicia — follow-up agendado, cadência de prospecção.
 * É o que o hold de go-live existe para segurar.
 */
const PROACTIVE_SEND_JOB_KIND = 'followup_turn';

/** O canal pelo qual o job vai SAIR — o mesmo a que o handler chega. */
// A resolução vive na fila: o claim e o relógio aplicam a mesma chave ANTES
// deste tick, sem permitir um envio no intervalo entre as retenções.

/**
 * O canal que o hold usou fica no job (`held_channel_session_id`), e é por ele
 * que a liberação casa:
 */
const CANAL_DO_JOB_RETIDO = `coalesce(j.payload->>'held_channel_session_id', j.payload->>'channel_session_id')`;

/**
 * Intervalo entre dois retornos automáticos que voltam de uma retenção, no mesmo
 * número. ponytail: constante;
 */
export const INTERVALO_ENTRE_RETIDOS_MS = 5 * 60_000;

/**
 * Para quando os retornos retidos de UM número voltam, na ordem em que estavam
 * marcados (`devidos` em ordem crescente).
 */
export function espacarRetidos(
  devidos: Date[],
  agora: Date,
  knobs: PacingKnobs,
  intervaloMs: number = INTERVALO_ENTRE_RETIDOS_MS,
): Date[] {
  let livre = agora.getTime();
  return devidos.map((devido) => {
    let quando = new Date(Math.max(devido.getTime(), livre));
    if (!janelaDeEnvioAberta(quando, knobs)) {
      quando = proximaAberturaDaJanela(quando, knobs, false, () => 0);
    }
    livre = quando.getTime() + intervaloMs;
    return quando;
  });
}

interface JobLiberado {
  id: string;
  organization_id: string;
  kind: string;
  canal: string;
  /** `infinity` chega do driver como número, não Date. */
  run_after: Date | number;
  agora: Date;
}

/** Reagenda, espaçados por número, os retornos automáticos que acabaram de ser liberados. */
async function espacarLiberados(db: Queryable, liberados: JobLiberado[]): Promise<void> {
  const porCanal = new Map<string, Array<{ id: string; devido: Date }>>();
  for (const job of liberados) {
    if (job.kind !== PROACTIVE_SEND_JOB_KIND || !(job.run_after instanceof Date)) continue;
    const chave = `${job.organization_id}:${job.canal}`;
    porCanal.set(chave, [...(porCanal.get(chave) ?? []), { id: job.id, devido: job.run_after }]);
  }
  const ids: string[] = [];
  const quando: string[] = [];
  for (const [chave, jobs] of porCanal) {
    const [org, canal] = chave.split(':') as [string, string];
    jobs.sort((a, b) => a.devido.getTime() - b.devido.getTime() || a.id.localeCompare(b.id));
    const { knobs } = await loadChannelKnobs(db, org, canal);
    const agenda = espacarRetidos(jobs.map((j) => j.devido), liberados[0]!.agora, knobs);
    jobs.forEach((job, i) => {
      const at = agenda[i]!;
      if (at.getTime() === job.devido.getTime()) return;
      ids.push(job.id);
      quando.push(at.toISOString());
    });
  }
  if (ids.length === 0) return;
  await db.query(
    `update job_queue j set run_after = x.at
     from unnest($1::uuid[], $2::timestamptz[]) as x(id, at)
     where j.id = x.id`,
    [ids, quando],
  );
}

/**
 * Retém jobs 'pending' de sessão não-WORKING ou sob hold de saúde (run_after =
 * infinity, com o run_after original guardado no payload) e libera quando a …
 */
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
  // Liberar e espaçar na MESMA transação: entre os dois passos o job ficaria
  // `pending` com o horário original, já passado, e o worker o pegaria antes …
  const client = await harness.connect();
  // #2624 — quem falhou dentro da transação volta ao pool COM o erro (o pg-pool
  // descarta a conexão); o caminho feliz segue com release() sem argumento.
  let erroNaTransacao: Error | undefined;
  try {
    await client.query('begin');
    const release = await client.query<JobLiberado>(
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
         and ${CANAL_DO_JOB_RETIDO} = s.id::text
       returning j.id, j.organization_id, j.kind, s.id::text as canal, j.run_after, now() as agora`,
      [SESSION_HEALTHY_STATUS, PROACTIVE_SEND_JOB_KIND],
    );
    await espacarLiberados(client, release.rows);
    await client.query('commit');
    return { held: hold.rowCount ?? 0, released: release.rowCount ?? 0 };
  } catch (err) {
    erroNaTransacao = err instanceof Error ? err : new Error(String(err));
    try {
      await client.query('rollback');
    } catch (rollbackErr) {
      throw new AggregateError([err, rollbackErr], 'rollback failed while releasing held jobs');
    }
    throw err;
  } finally {
    client.release(erroNaTransacao);
  }
}

/** Métrica de saúde por sessão — exposta no payload do /healthz do worker. */
export interface SessionHealthMetric {
  organization_id: string;
  channel_session_id: string;
  status: string;
  /** segundos desde a última atualização da sessão (aproximação do tempo no estado). */
  seconds_in_status: number;
  /** jobs de envio retidos pelo hold */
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
                and ${CANAL_DO_JOB_RETIDO} = s.id::text) as held_jobs
     from channel_sessions s
     order by s.updated_at desc
     limit 50`,
  );
  return rows;
}
