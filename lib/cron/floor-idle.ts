import type pg from "pg";

import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { REPLY_FIRST_CHANNELS } from "@/lib/channels/capabilities";
import { logger } from "@/lib/logger";

export const CRON_RESOURCES = [
  "prospeccao",
  "campanhas",
  "historico",
  "agenda_google",
  "agenda_google_push",
  "webhook_replay",
  "followup",
  "followup_silencio",
  "fila_followup",
  "pausa_de_canal",
  "propostas",
  "fila_de_soneca",
  "mensagem_presa",
  "ligacao_presa",
  "redacao_de_storage",
  "devolucao_de_handoff",
  "devolucao_ao_rodizio",
  "canal_vigiado",
  "mcp_a_revogar",
  "lembrete_de_tarefa",
  "lembrete_de_agenda",
  "roteamento",
  "catalogo_do_feed",
] as const;
export type CronResource = (typeof CRON_RESOURCES)[number];

export const SNAPSHOT_TTL_MS = 30_000;

const LIMIT_OF_READ_MS = 2_000;

const SQL_OF_SNAPSHOT = `
select
  exists (
    select 1 from prospecting_campaigns
     where status in ('running', 'draft', 'paused')
        or search_status in ('starting', 'running')
  ) as prospeccao,
  exists (
    select 1 from campaigns where status in ('running', 'scheduled')
  ) as campanhas,
  (
    exists (
      select 1 from importacoes_de_historico where status in ('rodando', 'aguardando')
    )
    or exists (
      select 1 from event_log
       where event_type = 'channel_session.status_changed'
         and payload ->> 'from_status' = 'WORKING'
         and created_at > now() - interval '8 days'
    )
    or exists (
      select 1 from agent_inbox_items
       where status = 'open'
         and kind in ('recuperacao_da_queda', 'cliente_sem_resposta_na_queda')
    )
  ) as historico,
  exists (
    select 1 from calendar_connections
     where status = 'healthy' and provider = 'google_calendar'
  ) as agenda_google,
  exists (
    select 1 from calendar_appointments
     where needs_google_push
        or (google_event_id is not null and google_conflict is null)
        or google_conflict -> 'resolution' is not null
  ) as agenda_google_push,
  (
    exists (
      select 1 from webhook_events_log
       where status = 'error' and (error_message like 'transient:%' or error_message like 'transitoria:%')
    )
    or exists (
      select 1 from webhook_events_log
       where status = 'received' and valid_signature
         and provider = any($1::text[])
    )
  ) as webhook_replay,
  exists (
    select 1 from followup_enrollments e
     where e.status in ('active', 'waiting_reply', 'dormant')
       and e.next_eval_at <= now()
       and (e.claimed_until is null or e.claimed_until < now())
       and exists (select 1 from organizations o where o.id = e.organization_id and o.status = 'active')
  ) as followup,
  exists (
    select 1 from followup_flow_pointers where status = 'active'
  ) as followup_silencio,
  exists (
    select 1 from job_queue where kind = 'followup_turn' and status = 'pending'
  ) as fila_followup,
  exists (
    select 1 from channel_schedules
     where status in ('scheduled', 'running') and starts_at <= now()
  ) as pausa_de_canal,
  exists (
    select 1 from crm_proposals where status = 'enviando'
  ) as propostas,
  exists (
    select 1 from conversations
     where snooze_until is not null and snooze_until <= now()
  ) as fila_de_soneca,
  (
    exists (
      select 1 from messages
       where direction = 'outbound' and status = 'sending'
         and created_at < now() - interval '3 minutes'
    )
    or exists (
      select 1 from messages
       where direction = 'outbound' and status = 'queued'
         and created_at < now() - interval '10 minutes'
         and created_at > now() - interval '25 hours'
    )
  ) as mensagem_presa,
  exists (
    select 1 from voice_calls
     where status in ('starting', 'ringing')
       and created_at < now() - interval '3 minutes'
  ) as ligacao_presa,
  exists (
    select 1 from storage_redaction_queue where status = 'pending'
  ) as redacao_de_storage,
  exists (
    select 1 from conversations
     where is_group = false
       and status in ('open', 'pending', 'claimed', 'ai_handling')
       and (bot_silenced_until is not null or assignee_kind = 'user' or assigned_to_user_id is not null)
  ) as devolucao_de_handoff,
  exists (
    select 1 from conversations
     where is_group = false
       and status in ('open', 'pending', 'claimed', 'ai_handling')
       and assigned_to_user_id is not null
  ) as devolucao_ao_rodizio,
  exists (
    select 1 from channel_sessions where archived_at is null
  ) as canal_vigiado,
  exists (
    select 1 from contato_mcp_credenciais
     where revogado_em is null and revogar_apos <= now()
  ) or exists (
    select 1 from mcp_oauth_pedidos where expira_em < now() - interval '1 day'
  ) as mcp_a_revogar,
  exists (
    select 1 from crm_tasks
     where status in ('pending', 'in_progress')
       and assigned_to is not null and due_date is not null
       and due_date between now() - interval '1 day' and now() + interval '1 day'
  ) as lembrete_de_tarefa,
  exists (
    select 1 from calendar_appointments
     where status = 'confirmed' and contact_id is not null
       and starts_at > now() and starts_at <= now() + interval '30 days'
  ) or exists (
    select 1 from agent_inbox_items
     where ref_kind = 'agenda_reminder_sender' and status = 'open'
  ) as lembrete_de_agenda,
  exists (
    select 1 from event_log
     where event_type = 'conversation.routing_requested'
       and (
         (status = 'pending' and (next_attempt_at is null or next_attempt_at <= now()))
         or (status = 'processing' and updated_at <= now() - interval '5 minutes')
       )
  ) as roteamento,
  exists (
    select 1 from catalog_feed_sources where ativo = true
  ) as catalogo_do_feed
`;

type Snapshot = { emUso: Record<CronResource, boolean>; ate: number };

let snapshot: Snapshot | null = null;
let loading: Promise<Record<CronResource, boolean>> | null = null;
let generation = 0;

export type GateDatabase = Pick<pg.Pool, "query">;

function snapshotComplete(row: Record<string, unknown> | undefined): Record<CronResource, boolean> {
  return Object.fromEntries(CRON_RESOURCES.map((r) => [r, row?.[r] === true])) as Record<CronResource, boolean>;
}

const ALL_IN_USAGE = Object.fromEntries(CRON_RESOURCES.map((r) => [r, true])) as Record<CronResource, boolean>;

function withLimit<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const clock = setTimeout(() => reject(new Error(`reading the snapshot exceeded ${ms} ms`)), ms);
    promise.then(
      (value) => {
        clearTimeout(clock);
        resolve(value);
      },
      (error) => {
        clearTimeout(clock);
        reject(error);
      },
    );
  });
}

async function readSnapshot(db?: GateDatabase): Promise<Record<CronResource, boolean>> {
  try {
    const database = db ?? getRequestPool();
    const { rows } = await withLimit(
      Promise.resolve(database.query(SQL_OF_SNAPSHOT, [[...REPLY_FIRST_CHANNELS]])) as Promise<{ rows: unknown[] }>,
      LIMIT_OF_READ_MS,
    );
    return snapshotComplete(rows[0] as Record<string, unknown> | undefined);
  } catch (errorLocal) {
    logger.warn("piso ocioso do cron: leitura do retrato falhou — as rotas seguem o caminho normal", {
      detalhe: errorLocal instanceof Error ? errorLocal.message : String(errorLocal),
    });
    return ALL_IN_USAGE;
  }
}

export async function resourceHasWork(
  feature: CronResource,
  nowLocal: number = Date.now(),
  db?: GateDatabase,
): Promise<boolean> {
  if (snapshot !== null && snapshot.ate > nowLocal) return snapshot.emUso[feature];
  const mineGeneration = generation;
  loading ??= readSnapshot(db);
  const inUsage = await loading;
  if (generation === mineGeneration) {
    loading = null;
    snapshot = { emUso: inUsage, ate: nowLocal + SNAPSHOT_TTL_MS };
  }
  return inUsage[feature];
}

export async function idleResource(
  featureLocal: CronResource,
  nowLocal2: number = Date.now(),
  db?: GateDatabase,
): Promise<boolean> {
  return !(await resourceHasWork(featureLocal, nowLocal2, db));
}

export function invalidateSnapshot(): void {
  snapshot = null;
  loading = null;
  generation += 1;
}

export const forgetSnapshot = invalidateSnapshot;

/** Semeia o retrato sem tocar no banco. Só o teste usa (`tests/unit/floor-crons-idle.test.ts`): */
export function seedSnapshot(
  inUsageLocal: Record<CronResource, boolean>,
  until: number = Date.now() + SNAPSHOT_TTL_MS,
): void {
  snapshot = { emUso: inUsageLocal, ate: until };
  loading = null;
}
