
import { z } from 'zod';
import type pg from 'pg';

import { loadConversationAgentConfig, type PublishedAgentConfig } from '../../agent/agent-config';
import { insertInboxItem } from '../../db/repository';
import type { Logger } from '../../obs/logger';
import { enqueueJob } from '../../queue/queue';
import { janelaDeRespostaAberta, soltarAdiadoPelaJanela } from '../../pacing/adiados-da-janela';
import { decidirRajada, debounceEfetivo } from './debounce';
import {
  intervaloEfetivo,
  runAfterComIntervalo,
  ultimaRespostaDaIa,
} from './intervalo-entre-respostas';
import { avisoDeEventoMorto, IA_QUE_NAO_RESPONDEU } from '@/lib/event-log/aviso-de-evento-morto';
import { acordarLacoDeEventLog } from '@/lib/event-log/sinal-de-trabalho';
import { canalDesativado } from '@/lib/channels/desativado';
import { TETO_DA_ESPERA_DA_DERIVACAO_MS } from '@/lib/messaging/media/derivable';
import {
  haLeitorDaDescricao,
  LOTE_DE_REABERTURA,
  reabrirLeituraAdiada,
} from '@/lib/messaging/media/leitura-adiada';
import { midiaDerivavelPendente } from './midia-derivavel';
import { haQuemAtendaASessao } from '@/lib/ai/agents/quem-atende-a-sessao';
import { decidirElegibilidadeDaConversa } from '@/lib/ai/elegibilidade/consulta-pg';
import { deveCederTurnoAoRetorno } from '@/lib/followup/ceder-turno-ao-retorno';
import { grupoLiberaIa } from '@/lib/grupos/ia-no-grupo';
import { ehOperante } from '@/lib/organizacao/operante';

const DRAIN_CONSUMER = 'agent-engine';

const dispatchPayloadSchema = z
  .object({
    conversation_id: z.string().uuid(),
    contact_id: z.string().uuid(),
    channel_session_id: z.string().uuid(),
    inbound_message_id: z.string().uuid(),
  })
  .passthrough();

interface EventRow {
  id: string;
  organization_id: string;
  payload: unknown;
  attempts: number;
  created_at: string;
}

export interface DrainKnobs {
  batchSize: number;
  intervalMs: number;
  idleIntervalMs: number;

  debounceMs: number;

  reapTimeoutMs: number;
  /**
   * Janela de validade da autorização de IA de um contato (gate 'allowlist').
   * Só consultada em canal com `metadata.ai_gate = 'allowlist'`.
   */
  allowlistTtlMs?: number;

  clock?: () => Date;

  acordarFila?: () => void;
}


const DEFAULT_ALLOWLIST_TTL_MS = 21 * 24 * 60 * 60 * 1000;


export async function drainTick(pool: pg.Pool, knobs: DrainKnobs, log: Logger): Promise<number> {


  await pool.query(
    `update event_log set status = 'pending', updated_at = now()
     where event_type = 'ai_agent.dispatch_requested'
       and status = 'processing'
       and $1 = any(consumed_by)
       and updated_at < now() - make_interval(secs => $2 / 1000.0)`,
    [DRAIN_CONSUMER, knobs.reapTimeoutMs],
  );

  const { rows: events } = await pool.query<EventRow>(
    `update event_log e
     set status = 'processing', attempts = e.attempts + 1,
         consumed_by = array_append(array_remove(coalesce(e.consumed_by, '{}'), $2), $2),
         updated_at = now()
     where e.id in (
       select id from event_log
       where event_type = 'ai_agent.dispatch_requested'
         and status = 'pending'
         and (next_attempt_at is null or next_attempt_at <= now())
       order by created_at
       limit $1
       for update skip locked
     )
     returning e.id, e.organization_id, e.payload, e.attempts, e.created_at`,
    [knobs.batchSize, DRAIN_CONSUMER],
  );

  for (const event of events) {
    try {
      const outcome = await processEvent(pool, event, knobs, log);
      if (outcome === 'adiar') {


        await pool.query(
          `update event_log
           set status = 'pending', attempts = greatest(attempts - 1, 0),
               next_attempt_at = now() + make_interval(secs => $2 / 1000.0), updated_at = now()
           where id = $1`,
          [event.id, DERIVATION_WAIT_MS],
        );
        continue;
      }
      await pool.query(`update event_log set status = 'done', updated_at = now() where id = $1`, [
        event.id,
      ]);
    } catch (err) {
      const message = (err instanceof Error ? err.message : String(err)).slice(0, 300);
      const terminal = event.attempts >= 5;
      await pool.query(
        `update event_log
         set status = $2, last_error = $3, next_attempt_at = now() + interval '30 seconds',
             updated_at = now()
         where id = $1`,
        [event.id, terminal ? 'dead' : 'pending', message],
      );
      log.error('drain: evento falhou', { event_id: event.id, terminal, error: message });
      if (terminal) await notifyDeadDispatch(pool, event, message, log);
    }
  }
  return events.length;
}


async function notifyDeadDispatch(
  pool: pg.Pool,
  event: EventRow,
  reason: string,
  log: Logger,
): Promise<void> {
  const { title, body } = avisoDeEventoMorto({
    eventType: 'ai_agent.dispatch_requested',

    tentativas: event.attempts,
    motivo: reason,
    efeito: IA_QUE_NAO_RESPONDEU,
  });
  try {
    await insertInboxItem(
      pool,
      event.organization_id,
      { kind: 'event_dead', severity: 'critical', title, body },
      'kind_e_titulo',
    );
  } catch (err) {
    log.error('drain: aviso de despacho morto falhou', {
      event_id: event.id,
      error: (err instanceof Error ? err.message : String(err)).slice(0, 300),
    });
  }
}


const DERIVATION_WAIT_MS = 4_000;

type EventOutcome = 'processado' | 'adiar';


async function eventAgent(
  pool: pg.Pool,
  event: EventRow,
  p: { conversation_id: string; channel_session_id: string },
  log: Logger,
): Promise<PublishedAgentConfig | null> {
  try {
    return await loadConversationAgentConfig(pool, event.organization_id, p.conversation_id, p.channel_session_id);
  } catch (err) {
    log.warn('drain: agente da conversa não resolveu — janela da instalação, sem intervalo, e foto pela régua da empresa', {
      event_id: event.id,
      error: (err instanceof Error ? err.message : String(err)).slice(0, 160),
    });
    return null;
  }
}

async function processEvent(
  pool: pg.Pool,
  event: EventRow,
  knobs: DrainKnobs,
  log: Logger,
): Promise<EventOutcome> {
  const parsed = dispatchPayloadSchema.safeParse(event.payload);
  if (!parsed.success) {


    log.warn('drain: payload de dispatch fora do contrato — evento descartado', {
      event_id: event.id,
    });
    return 'processado';
  }
  const p = parsed.data;

  // Organização parada (suspensa, redigida, arquivada) não gera turno: o evento
  // é consumido sem job.
  const { rows: modeRows } = await pool.query<{ mode: string | null; status: string | null }>(
    `select settings->>'ai_dispatch_mode' as mode, status from organizations where id = $1`,
    [event.organization_id],
  );
  if (!ehOperante(modeRows[0]?.status)) {
    log.info('drain: organização não operante — evento consumido sem job', { event_id: event.id });
    return 'processado';
  }


  if (modeRows[0]?.mode === 'external') {
    log.info('drain: org em modo external (spec 14) — evento pulado', { event_id: event.id });
    return 'processado';
  }



  if (p.channel_session_id) {
    const { rows: channelRows } = await pool.query<{ metadata: unknown }>(
      'select metadata from channel_sessions where organization_id = $1 and id = $2',
      [event.organization_id, p.channel_session_id],
    );
    const meta = channelRows[0]?.metadata;
    if (canalDesativado(meta)) {
      log.info('drain: canal desativado — evento consumido sem job', { event_id: event.id });
      return 'processado';
    }
  }

  // Grupos: skip, com UMA exceção estreita (regra dura nº 12 + #2729) — o
  // evento marcado done sem job continua sendo o padrão de 100% das …
  const { rows: convRows } = await pool.query<{ is_group: boolean; ia_responde: boolean | null }>(
    `select c.is_group, g.ia_responde
       from conversations c
       left join channel_session_groups g
         on g.organization_id = c.organization_id
        and g.channel_session_id = c.channel_session_id
        and g.group_chat_id = c.group_chat_id
      where c.organization_id = $1 and c.id = $2`,
    [event.organization_id, p.conversation_id],
  );
  if (convRows[0]?.is_group !== false) {
    if (!grupoLiberaIa(convRows[0]?.ia_responde)) {
      log.info('drain: conversa de grupo sem a chave da IA liberada — evento pulado', { event_id: event.id });
      return 'processado';
    }
    log.info('drain: grupo liberado pela chave por grupo (#2729) — turno segue o caminho normal', {
      event_id: event.id,
    });
  }



  const hasReader = await haQuemAtendaASessao(pool, event.organization_id, p.channel_session_id);
  if (hasReader === false) {
    log.info('drain: nenhum agente publicado para a sessão — turno pulado (sem gasto)', {
      event_id: event.id,
      channel_session_id: p.channel_session_id,
    });
    return 'processado';
  }



  const { rows: lastInbound } = await pool.query<{ id: string }>(
    `select id from messages
     where organization_id = $1 and conversation_id = $2 and direction = 'inbound'
     order by coalesce(sent_at, created_at) desc, created_at desc, id desc
     limit 1`,
    [event.organization_id, p.conversation_id],
  );
  if (lastInbound[0] !== undefined && lastInbound[0].id !== p.inbound_message_id) {
    log.info('drain: evento superado por inbound mais recente — turno pulado (sem gasto)', {
      event_id: event.id,
      inbound_message_id: p.inbound_message_id,
      ultima_inbound_id: lastInbound[0].id,
    });
    return 'processado';
  }



  if (
    await deveCederTurnoAoRetorno(pool, {
      organizationId: event.organization_id,
      contactId: p.contact_id,
      conversationId: p.conversation_id,
      messageId: p.inbound_message_id,
    })
  ) {
    log.info('drain: turno cedido ao follow-up de retorno — inbound_turn pulado', {
      event_id: event.id,
      contact_id: p.contact_id,
    });
    return 'processado';
  }

  // GATE DE ELEGIBILIDADE (opt-in por canal — `metadata.ai_gate = 'allowlist'`).
  const {rows:assistance}=await pool.query<{available:boolean}>(`select exists(
    select 1 from ai_agents a join ai_agent_versions v on v.organization_id=a.organization_id and v.id=a.published_version_id
    where a.organization_id=$1 and a.archived_at is null and a.operation_mode='assisted' and v.status='published'
    and(v.channel_session_id=$2 or exists(select 1 from ai_routers r where r.organization_id=a.organization_id and r.channel_session_id=$2 and r.is_active and(r.fallback_agent_id=a.id or exists(select 1 from ai_router_members m where m.organization_id=r.organization_id and m.router_id=r.id and m.agent_id=a.id))))) as available`,[event.organization_id,p.channel_session_id]);
  const canAssist=assistance[0]?.available===true;
  try {
    const eligibility = await decidirElegibilidadeDaConversa(pool, {
      organizationId: event.organization_id,
      conversationId: p.conversation_id,
      agora: new Date(),
      ttlMs: knobs.allowlistTtlMs ?? DEFAULT_ALLOWLIST_TTL_MS,
    });
    if (!canAssist && eligibility !== null && !eligibility.permite) {
      log.info('drain: conversa não elegível para IA — turno pulado (sem gasto)', {
        event_id: event.id,
        conversation_id: p.conversation_id,
        motivo: eligibility.motivo,
      });
      return 'processado';
    }
  } catch (err) {


    log.warn('drain: checagem de elegibilidade falhou — seguindo para o turno', {
      event_id: event.id,
      error: (err instanceof Error ? err.message : String(err)).slice(0, 160),
    });
  }


  const agentConfig = await eventAgent(pool, event, p, log);

  const agentSees = agentConfig !== null && agentConfig.imageVisionEnabled !== false;


  try {
    if (agentSees || (await haLeitorDaDescricao(pool, event.organization_id))) {
      const n = await reabrirLeituraAdiada(pool, event.organization_id, {
        conversationId: p.conversation_id,
        limite: agentSees ? agentConfig.historyMessageWindow : LOTE_DE_REABERTURA,
      });
      if (n > 0) log.info('drain: leitura de mídia adiada pedida antes do turno', { event_id: event.id, reabertas: n });
    }
  } catch (err) {
    log.warn('drain: não consegui pedir a leitura adiada — turno segue', {
      event_id: event.id,
      error: (err instanceof Error ? err.message : String(err)).slice(0, 160),
    });
  }



  const media = await midiaDerivavelPendente(pool, {
    organizationId: event.organization_id,
    conversationId: p.conversation_id,
  });
  if (media !== null) {
    const waitingSince = Date.now() - new Date(media.quando).getTime();
    if (waitingSince < TETO_DA_ESPERA_DA_DERIVACAO_MS) {
      log.info('drain: mídia ainda sendo transcrita — turno adiado', {
        event_id: event.id,
        tipo: media.type,
        esperando_ha_ms: waitingSince,
      });


      acordarLacoDeEventLog();
      return 'adiar';
    }
    log.warn('drain: derivação não concluiu no teto — seguindo sem o texto', {
      event_id: event.id,
      tipo: media.type,
      esperando_ha_ms: waitingSince,
    });
  }



  const adjustments = {
    debounceMs: debounceEfetivo(agentConfig?.inboundDebounceMs ?? null, knobs.debounceMs),

    intervaloEntreRespostasMs: intervaloEfetivo(agentConfig?.replyMinIntervalMs ?? null),
  };
  const burst = await decidirRajada(
    pool,
    { organizationId: event.organization_id, contactId: p.contact_id },
    adjustments.debounceMs,
    Date.now(),


    () =>
      janelaDeRespostaAberta(pool, {
        organizationId: event.organization_id,
        channelSessionId: p.channel_session_id,
        agora: knobs.clock?.() ?? new Date(),
        log,
      }),
  );
  if (burst.tipo === 'coalescido') {
    log.info('drain: rajada coalescida em job pendente', {
      event_id: event.id,
      job_id: burst.jobId,
    });
    return 'processado';
  }


  if (burst.caronaRecusadaEm !== undefined) {
    let awakened = false;
    try {
      awakened = await soltarAdiadoPelaJanela(pool, burst.caronaRecusadaEm);
    } catch (err) {
      log.warn('drain: não consegui acordar o job adiado com a janela aberta', {
        event_id: event.id,
        job_id: burst.caronaRecusadaEm,
        error: (err instanceof Error ? err.message : String(err)).slice(0, 160),
      });
    }
    log.info('drain: job adiado pela janela não recebe carona — mensagem enfileirada à parte', {
      event_id: event.id,
      job_id: burst.caronaRecusadaEm,
      acordado: awakened,
    });
  }



  let runAfter = burst.runAfter;
  if (adjustments.intervaloEntreRespostasMs > 0) {
    try {
      const last = await ultimaRespostaDaIa(pool, {
        organizationId: event.organization_id,
        conversationId: p.conversation_id,
      });
      runAfter = runAfterComIntervalo(runAfter, last, adjustments.intervaloEntreRespostasMs);
    } catch (err) {
      log.warn('drain: não consegui medir o intervalo entre respostas — turno sem espera extra', {
        event_id: event.id,
        error: (err instanceof Error ? err.message : String(err)).slice(0, 160),
      });
    }
  }
  const { job, deduped } = await enqueueJob(pool, event.organization_id, {
    kind: 'inbound_turn',
    leadId: p.contact_id,
    sourceEventId: event.id,
    payload: {
      conversation_id: p.conversation_id,
      contact_id: p.contact_id,
      channel_session_id: p.channel_session_id,
      inbound_message_id: p.inbound_message_id,
      crm_event_id: event.id,
    },
    ...(runAfter !== undefined ? { runAfter } : {}),
  });
  log.info('drain: job de turno enfileirado', { event_id: event.id, job_id: job.id, deduped });


  knobs.acordarFila?.();
  return 'processado';
}


export const TICKS_PARA_PARADO = 20;


interface DrainWatch {
  ultimoTickEm: number | null;
  limiteMs: number | null;
}
const watch: DrainWatch = { ultimoTickEm: null, limiteMs: null };


export interface ProntidaoDoDrainDaIa {

  ultimo_tick_ha_ms: number | null;

  limite_ms: number | null;

  parado: boolean;
}


export function prontidaoDoDrainDaIa(nowMs: number = Date.now()): ProntidaoDoDrainDaIa {
  const { ultimoTickEm: lastTickAt, limiteMs: limitMs } = watch;
  if (lastTickAt === null || limitMs === null) {
    return { ultimo_tick_ha_ms: null, limite_ms: limitMs, parado: false };
  }
  const has = Math.max(0, nowMs - lastTickAt);
  return { ultimo_tick_ha_ms: has, limite_ms: limitMs, parado: has > limitMs };
}


export function _reiniciarVigilanciaDoDrain(): void {
  watch.ultimoTickEm = null;
  watch.limiteMs = null;
}


export async function runDrainLoop(
  pool: pg.Pool,
  knobs: DrainKnobs,
  log: Logger,
  signal: AbortSignal,
): Promise<void> {


  watch.limiteMs = knobs.idleIntervalMs * TICKS_PARA_PARADO;
  watch.ultimoTickEm = Date.now();
  while (!signal.aborted) {
    let drained = 0;
    try {
      drained = await drainTick(pool, knobs, log);
    } catch (err) {
      log.error('drain: tick falhou', {
        error: (err instanceof Error ? err.message : String(err)).slice(0, 300),
      });
    }

    watch.ultimoTickEm = Date.now();
    if (signal.aborted) break;


    const waitMs =
      drained >= knobs.batchSize ? 0 : drained > 0 ? knobs.intervalMs : knobs.idleIntervalMs;
    await new Promise<void>((resolve) => {


      const finish = (): void => {
        clearTimeout(timer);
        signal.removeEventListener('abort', finish);
        resolve();
      };
      const timer = setTimeout(finish, waitMs);
      signal.addEventListener('abort', finish, { once: true });
    });
  }
}
