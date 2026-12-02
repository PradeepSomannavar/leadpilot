
import type { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';

export type JobKind =
  | 'inbound_turn'
  | 'followup_turn'
  | 'watchdog'
  | 'flywheel'
  | 'case_reply_turn'
  | 'operator_turn'
  | 'transactional_delivery'
  | 'approved_reply'
  | 'history_analysis';
export type JobStatus = 'pending' | 'running' | 'done' | 'failed' | 'dead';

export interface JobRow {
  id: string;
  organization_id: string;
  contact_id: string | null;
  kind: JobKind;
  source_event_id: string | null;
  payload: Record<string, unknown>;

  catalog_presentation_snapshot?: unknown;
  status: JobStatus;
  priority: number;
  run_after: Date;
  attempts: number;
  max_attempts: number;
  last_error: string | null;
  locked_by: string | null;
  locked_at: Date | null;

  claim_acquired_at?: string;
  created_at: Date;
}


export interface Queryable {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<QueryResult<R>>;
}



const CLAIM_LOCK_KEY = 727258;

export interface EnqueueInput {
  kind: JobKind;
  leadId?: string | null;
  sourceEventId?: string | null;
  payload?: Record<string, unknown>;
  priority?: number;
  runAfter?: Date;
  maxAttempts?: number;
}


export async function enqueueJob(
  db: Queryable,
  tenantId: string,
  input: EnqueueInput,
): Promise<{ job: JobRow; deduped: boolean }> {
  try {
    const { rows } = await db.query<JobRow>(
      `insert into job_queue
         (organization_id, contact_id, kind, source_event_id, payload, priority, run_after, max_attempts)
       values
         ($1, $2, $3, $4, $5,
          coalesce($6::smallint, 100),      -- espelham os defaults do DDL (0002)
          coalesce($7::timestamptz, now()),
          coalesce($8::smallint, 5))
       returning *`,
      [
        tenantId,
        input.leadId ?? null,
        input.kind,
        input.sourceEventId ?? null,
        input.payload ?? {},
        input.priority ?? null,
        input.runAfter ?? null,
        input.maxAttempts ?? null,
      ],
    );
    return { job: mustRow(rows, 'job_queue insert'), deduped: false };
  } catch (err) {
    if (!isUniqueViolation(err) || input.sourceEventId == null) {
      throw err;
    }
    const { rows } = await db.query<JobRow>(
      'select * from job_queue where organization_id = $1 and source_event_id = $2',
      [tenantId, input.sourceEventId],
    );
    return { job: mustRow(rows, 'job_queue dedup'), deduped: true };
  }
}

export interface ClaimOptions {
  workerId: string;

  maxConcurrency: number;

  batchSize?: number;
}


export const CANAL_DO_JOB_SQL = `coalesce(
         j.payload->>'channel_session_id',
         (select c.channel_session_id::text from conversations c
           where c.organization_id = j.organization_id
             and c.contact_id = j.contact_id
             and c.id::text = j.payload #>> '{service_boundary,conversation_id}'))`;


const JOB_WITHOUT_CHANNEL_HOLD_SQL = `(j.kind not in ('inbound_turn', 'followup_turn')
      or not exists (
        select 1 from channel_sessions s
        left join channel_session_health h
          on h.organization_id = s.organization_id and h.channel_session_id = s.id
        where s.organization_id = j.organization_id
          and s.id::text = ${CANAL_DO_JOB_SQL}
          and (s.status <> 'WORKING'
               or (coalesce(h.health_hold_active, false)
                   and (h.health_hold_reason is distinct from 'go_live' or j.kind = 'followup_turn')))
      ))`;

const CLAIM_SQL = `
  -- Reter também respeita o contrato não-bloqueante do claim: uma linha
  -- travada por outra conexão não segura o job saudável de outra lane. Usa
  -- o mesmo tamanho de lote já calculado, sem varrer/escrever toda a fila.
  with para_reter as materialized (
    select j.id, ${CANAL_DO_JOB_SQL} as canal
    from job_queue j
    where j.status = 'pending'
      and not (j.payload ? 'held_run_after')
      and not ${JOB_WITHOUT_CHANNEL_HOLD_SQL}
    order by j.priority, j.run_after, j.id
    limit $1
    for update of j skip locked
  ),
  retidos as (
    update job_queue j
    set payload = jsonb_set(j.payload, '{held_run_after}', to_jsonb(j.run_after))
                  || jsonb_build_object('held_channel_session_id', r.canal),
        run_after = 'infinity'
    from para_reter r
    where j.id = r.id
    returning j.id
  ),
  dedup as (
    -- etapa (a): no máximo 1 job por lane por lote; lane sem lead = o próprio id
    select distinct on (coalesce(j.contact_id, j.id)) j.id
    from job_queue j
    where j.status = 'pending' and j.run_after <= now()
      -- CTEs compartilham a foto anterior ao UPDATE. O RETURNING torna os
      -- conjuntos disjuntos sem depender de enxergar run_after já alterado.
      and not exists (select 1 from retidos where retidos.id = j.id)
      and ${JOB_WITHOUT_CHANNEL_HOLD_SQL}
      and (j.contact_id is null
           or not exists (select 1 from job_queue r
                          where r.contact_id = j.contact_id and r.status = 'running'))
    order by coalesce(j.contact_id, j.id), j.priority, j.run_after
  ),
  runnable as (
    -- etapa (b): lock sem bloquear ninguém
    select j.id from job_queue j
    join dedup d on d.id = j.id
    where j.status = 'pending'
    order by j.priority, j.run_after
    limit $1
    for update of j skip locked
  )
  update job_queue
  set status = 'running', locked_by = $2, locked_at = now(), attempts = attempts + 1
  where id in (select id from runnable)
  returning *, locked_at::text as claim_acquired_at`;



export async function faltaParaOProximoJob(pool: Pool): Promise<number | null> {
  const { rows } = await pool.query<{ falta_ms: number | null }>(
    `select case
              when min(run_after) is null then null
              -- O clamp é do TIMESTAMP, não do resultado — e a ordem é o
              -- conserto. Ver o parágrafo do 'infinity' no cabeçalho: em
              -- Postgres 15 a SUBTRAÇÃO estoura antes de qualquer least()
              -- ('cannot subtract infinite timestamps'), então clampar depois
              -- protege só quem já está no 17.
              else greatest(
                     extract(epoch from (
                       least(min(run_after), now() + interval '1 day') - now()
                     )) * 1000,
                     0
                   )::int
            end as falta_ms
       from job_queue
      where status = 'pending'`,
  );
  return rows[0]?.falta_ms ?? null;
}

export async function claimJobs(pool: Pool, opts: ClaimOptions): Promise<JobRow[]> {
  const client = await pool.connect();


  let transactionError: Error | undefined;
  try {
    await client.query('begin');
    await client.query('select pg_advisory_xact_lock($1)', [CLAIM_LOCK_KEY]);
    const running = await client.query<{ n: number }>(
      `select count(*)::int as n from job_queue where status = 'running'`,
    );
    const free = Math.min(
      opts.batchSize ?? opts.maxConcurrency,
      opts.maxConcurrency - (running.rows[0]?.n ?? 0),
    );
    if (free <= 0) {
      await client.query('rollback');
      return [];
    }
    const { rows } = await client.query<JobRow>(CLAIM_SQL, [free, opts.workerId]);
    await client.query('commit');
    return rows;
  } catch (err) {
    transactionError = err instanceof Error ? err : new Error(String(err));
    await rollback(client, err);
    if (isUniqueViolation(err)) {
      return []; // cinto do índice parcial: corrida residual perde só a rodada
    }
    throw err;
  } finally {
    client.release(transactionError);
  }
}


export async function completeJob<T = void>(
  pool: Pool,
  jobId: string,
  workerId: string,
  inSameCommit?: (tx: PoolClient) => Promise<T>,
  acquiredAt?: string,
): Promise<T> {
  const client = await pool.connect();


  let transactionError: Error | undefined;
  try {
    await client.query('begin');
    const result = (inSameCommit ? await inSameCommit(client) : undefined) as T;
    const done = await client.query(
      `update job_queue set status = 'done', locked_by = null, locked_at = null
       where id = $1 and status = 'running' and locked_by = $2 and ($3::timestamptz is null or locked_at=$3)`,
      [jobId, workerId, acquiredAt ?? null],
    );
    if (done.rowCount !== 1) {
      throw new Error(
        `lease of job ${jobId} lost on complete (re-claim after visibility timeout?) — effects discarded`,
      );
    }
    await client.query('commit');
    return result;
  } catch (err) {
    transactionError = err instanceof Error ? err : new Error(String(err));
    await rollback(client, err);
    throw err;
  } finally {
    client.release(transactionError);
  }
}


export async function failJob(
  db: Queryable,
  jobId: string,
  workerId: string,
  error: unknown,
  acquiredAt?: string,
): Promise<JobRow | null> {
  const { rows } = await db.query<JobRow>(
    `with updated as (
       update job_queue
       set status = case when attempts >= max_attempts then 'dead' else 'pending' end,
           run_after = case
             when attempts >= max_attempts then run_after
             else now() + (least(power(2, greatest(attempts - 1, 0)) * 10, 120) * interval '1 second')
           end,
           locked_by = null, locked_at = null, last_error = $3
       where id = $1 and status = 'running' and locked_by = $2 and ($4::timestamptz is null or locked_at=$4)
       returning *
     ),
     alert as (
       insert into agent_inbox_items (organization_id, kind, severity, title, body, ref_kind, ref_id)
       select organization_id, 'job_dead', 'critical',
              'Job descartado após esgotar tentativas',
              -- O erro que matou o job vai JUNTO. Antes o corpo era só
              -- 'kind=...; attempts=5' e jogava fora a única informação que
              -- resolveria: o aviso existia, e não dizia nada. Caso real desta
              -- VPS: 16 alertas críticos idênticos enquanto o erro guardado em
              -- last_error dizia exatamente o que configurar.
              'kind=' || kind || '; attempts=' || attempts
                || coalesce(chr(10) || 'Motivo: ' || left(last_error, 400), ''),
              'job_queue', id
       from updated
       where status = 'dead'
     )
     select * from updated`,
    [jobId, workerId, normalizeError(error), acquiredAt ?? null],
  );
  return rows[0] ?? null;
}

/**
 * Cancela o job em definitivo (status 'failed', terminal) — veto PERMANENTE de
 * negócio (ex.: 403 is_blocked no sink, F2-06):
 */
export async function cancelJob(
  db: Queryable,
  jobId: string,
  workerId: string,
  reason: string,
  acquiredAt?: string,
): Promise<JobRow | null> {
  const { rows } = await db.query<JobRow>(
    `update job_queue
     set status = 'failed', locked_by = null, locked_at = null, last_error = $3
     where id = $1 and status = 'running' and locked_by = $2 and ($4::timestamptz is null or locked_at=$4)
     returning *`,
    [jobId, workerId, normalizeError(reason), acquiredAt ?? null],
  );
  return rows[0] ?? null;
}


export async function rescheduleJob(
  db: Queryable,
  jobId: string,
  workerId: string,
  opts: {
    delayMs: number;
    reason: string;
    acquiredAt?: string;

    payloadPatch?: Record<string, unknown>;
  },
): Promise<JobRow | null> {
  const { rows } = await db.query<JobRow>(
    `update job_queue
     set status = 'pending', locked_by = null, locked_at = null,
         run_after = now() + ($3 * interval '1 millisecond'),
         attempts = greatest(attempts - 1, 0),
         last_error = $4,
         payload = coalesce(payload, '{}'::jsonb) || coalesce($6::jsonb, '{}'::jsonb)
     where id = $1 and status = 'running' and locked_by = $2 and ($5::timestamptz is null or locked_at=$5)
     returning *`,
    [
      jobId,
      workerId,
      opts.delayMs,
      normalizeError(opts.reason),
      opts.acquiredAt ?? null,
      opts.payloadPatch === undefined ? null : JSON.stringify(opts.payloadPatch),
    ],
  );
  return rows[0] ?? null;
}


export async function reapExpiredJobs(
  db: Queryable,
  opts: { visibilityTimeoutMs: number },
): Promise<{ revived: number; dead: number }> {
  const { rows } = await db.query<{ id: string; status: JobStatus }>(
    `with expired as (
       update job_queue
       set status = case
         -- An accepted approved reply only needs local receipt recognition.
         -- Exhausting send attempts must not discard that existing receipt.
         when kind='approved_reply' and exists(
           select 1 from send_ledger l where l.organization_id=job_queue.organization_id
           and l.job_id=job_queue.id and l.seq=1 and l.status='accepted'
         ) then 'pending'
         when attempts >= max_attempts then 'dead' else 'pending' end,
           locked_by = null, locked_at = null,
           last_error = coalesce(last_error, 'visibility timeout excedido (worker morto?)')
       where status = 'running' and locked_at < now() - ($1 * interval '1 millisecond')
       -- last_error PRECISA sair no returning: a CTE do alerta abaixo só
       -- enxerga as colunas devolvidas aqui, não as da tabela. Faltando ela, a
       -- query inteira morre com "column last_error does not exist" — e como
       -- este reap roda no BOOT do worker, o worker não subia.
       returning id, organization_id, kind, attempts, status, last_error
     ),
     alert as (
       insert into agent_inbox_items (organization_id, kind, severity, title, body, ref_kind, ref_id)
       select organization_id, 'job_dead', 'critical',
              'Job descartado após esgotar tentativas',
              -- O erro que matou o job vai JUNTO. Antes o corpo era só
              -- 'kind=...; attempts=5' e jogava fora a única informação que
              -- resolveria: o aviso existia, e não dizia nada. Caso real desta
              -- VPS: 16 alertas críticos idênticos enquanto o erro guardado em
              -- last_error dizia exatamente o que configurar.
              'kind=' || kind || '; attempts=' || attempts
                || coalesce(chr(10) || 'Motivo: ' || left(last_error, 400), ''),
              'job_queue', id
       from expired
       where status = 'dead'
     )
     select id, status from expired`,
    [opts.visibilityTimeoutMs],
  );
  return {
    revived: rows.filter((r) => r.status === 'pending').length,
    dead: rows.filter((r) => r.status === 'dead').length,
  };
}

/**
 * PII fora do banco de erro: last_error guarda SÓ a 1ª linha da mensagem, truncada —
 * nunca conteúdo de mensagem de lead (que erros de handler podem carregar no corpo).
 */
function normalizeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return (message.split('\n', 1)[0] ?? '').slice(0, 300);
}

function mustRow<T>(rows: T[], what: string): T {
  const row = rows[0];
  if (row === undefined) {
    throw new Error(`expected one row from ${what}, got none`);
  }
  return row;
}

async function rollback(client: PoolClient, cause: unknown): Promise<void> {
  try {
    await client.query('rollback');
  } catch (rollbackErr) {
    throw new AggregateError(
      [cause, rollbackErr],
      'rollback failed after an error in the queue transaction',
    );
  }
}



function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === '23505'
  );
}
