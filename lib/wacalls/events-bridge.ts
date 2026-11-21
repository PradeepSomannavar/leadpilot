/** Ponte de eventos WaCalls → Postgres — spec docs/specs/18-spec-voice-calls-wacalls.md §4.2. */
import type pg from 'pg';

import { phoneLookupVariants } from '@/lib/channels/phone-variants';
import { emitAgentActivityForContact } from '@/lib/leads/agent-activity';
import { motivoDaChamadaEmPortugues } from '@/lib/wacalls/motivo-da-chamada';

import type { Logger } from '../agent-engine/obs/logger';

export interface WacallsBridgeConfig {
  baseUrl: string;
  apiToken: string;
  /** Backoff de reconexão da SSE (ms) — sobe até este teto. */
  maxBackoffMs: number;
}

export interface WacallsSessionMap {
  channelSessionId: string;
  organizationId: string;
}

/** Enquanto a ligação está de pé, a IA não fala naquela conversa. */
const MOTIVO_DO_SILENCIO = 'Voice call in progress';

/** Teto do silêncio — anti-morte, não estimativa de duração. */
const TETO_DO_SILENCIO = "now() + interval '2 hours'";

/** A conversa 1:1 mais recente do contato — a mesma regra de `fn_service_observe`. */
const CONVERSA_DO_CONTATO = `
  select id from conversations
   where organization_id = $1 and contact_id = $2 and not is_group
   order by last_message_at desc nulls last, created_at desc
   limit 1`;

async function calarIaDuranteALigacao(
  pool: pg.Pool,
  organizationId: string,
  contactId: string,
): Promise<void> {
  await pool.query(
    `update conversations
        set bot_silenced_until = ${TETO_DO_SILENCIO},
            last_handoff_at = now(),
            last_handoff_reason = $3,
            updated_at = now()
      where id = (${CONVERSA_DO_CONTATO})
        -- NUNCA ENCURTA. Um handoff humano durável (infinity) vence este
        -- teto, e escrever por cima devolveria à IA uma conversa que uma pessoa
        -- tinha tomado para si de propósito. Mesma regra de atendimento-manual.
        and (bot_silenced_until is null or bot_silenced_until < ${TETO_DO_SILENCIO})`,
    [organizationId, contactId, MOTIVO_DO_SILENCIO],
  );
}

async function devolverAVozDaIa(
  pool: pg.Pool,
  organizationId: string,
  contactId: string,
): Promise<void> {
  await pool.query(
    // Só desfaz o que ESTA ponte fez. Sem o predicado do motivo, desligar o
    // telefone devolveria à IA uma conversa que um atendente tinha assumido no …
    `update conversations
        set bot_silenced_until = null,
            last_handoff_at = null,
            last_handoff_reason = null,
            updated_at = now()
      where organization_id = $1 and contact_id = $2 and last_handoff_reason = $3`,
    [organizationId, contactId, MOTIVO_DO_SILENCIO],
  );
}

/**
 * O `owner` que o upstream devolve é o `X-Client-Id` que NÓS mandamos ao iniciar
 * ou aceitar a chamada — sempre o `auth.users.id` da sessão autenticada …
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function donoValido(owner: unknown): string | null {
  return typeof owner === 'string' && UUID.test(owner) ? owner : null;
}

/** O contato do número que ligou ou foi ligado — pelas DUAS grafias do celular. */
const CONTATO_DO_PEER = (org: string, peer: string, variantes: string) => `
  coalesce(
  (select id from contacts
    where organization_id = ${org}
      and (phone_number = any(${variantes}::text[]) or wa_lid = ${peer})
      and is_merged_into is null
    order by (phone_number = '+' || ${peer}) desc
    limit 1),
  -- Sem principal com o número: a ficha que o tem como EXTRA (\`contact_phones\`).
  -- As variantes servem de chave sem risco: extra é sempre na forma canônica
  -- (CHECK da tabela), então a grafia sem o nono nunca casa extra nenhum.
  (select cp.contact_id from contact_phones cp
     join contacts c on c.id = cp.contact_id and c.organization_id = cp.organization_id
    where cp.organization_id = ${org}
      and cp.phone_number = any(${variantes}::text[])
      and c.is_merged_into is null
    limit 1))`;

/** `5511999999999@s.whatsapp.net` → `5511999999999`. JID sem o domínio. */
function peerToPhone(jid: string): string {
  return jid.split('@')[0] ?? jid;
}

async function resolveSession(
  pool: pg.Pool,
  cache: Map<string, WacallsSessionMap>,
  wacallsSessionId: string,
): Promise<WacallsSessionMap | null> {
  const cached = cache.get(wacallsSessionId);
  if (cached) return cached;
  const { rows } = await pool.query<{ id: string; organization_id: string }>(
    `select id, organization_id from channel_sessions
      where provider = 'wacalls' and wacalls_session_id = $1
        and archived_at is null`,
    [wacallsSessionId],
  );
  const row = rows[0];
  if (!row) return null;
  const mapped = { channelSessionId: row.id, organizationId: row.organization_id };
  cache.set(wacallsSessionId, mapped);
  return mapped;
}

async function handleAuthState(
  pool: pg.Pool,
  sess: WacallsSessionMap,
  ev: { paired: boolean; state: string; qr?: string },
  log: Logger,
): Promise<void> {
  if (!ev.paired) {
    // O APARELHO FOI DESVINCULADO — pelo celular (WhatsApp › Aparelhos
    // conectados), por `Logout`, ou por o WhatsApp ter derrubado o vínculo. …
    if (ev.state !== 'logged_out') return;
    const { rowCount } = await pool.query(
      `update channel_sessions
          set wacalls_paired_at = null,
              status = 'STOPPED',
              last_status_change_at = now(),
              updated_at = now()
        where id = $1 and wacalls_paired_at is not null`,
      [sess.channelSessionId],
    );
    if (rowCount) {
      log.warn('wacalls: aparelho de voz desvinculado', { channel_session_id: sess.channelSessionId });
    }
    return;
  }
  // A guarda era `wacalls_paired_at is distinct from now()`, e o comentário
  // dizia que isso evitava reescrever a cada heartbeat.
  const { rows } = await pool.query<{ primeiro: boolean }>(
    `update channel_sessions c
        set wacalls_paired_at = coalesce(c.wacalls_paired_at, now()),
            status = 'WORKING',
            updated_at = now()
       from (select id, wacalls_paired_at as antes from channel_sessions where id = $1) o
      where c.id = o.id
        and (o.antes is null or c.status is distinct from 'WORKING')
     returning (o.antes is null) as primeiro`,
    [sess.channelSessionId],
  );
  if (rows[0]?.primeiro) {
    log.info('wacalls: sessão pareada', { channel_session_id: sess.channelSessionId });
  } else if (rows.length > 0) {
    log.info('wacalls: sessão de voz voltou ao ar', {
      channel_session_id: sess.channelSessionId,
    });
  }
}

async function handleCallStatus(
  pool: pg.Pool,
  sess: WacallsSessionMap,
  ev: {
    id: string;
    status: string;
    peer: string;
    direction?: string;
    startedAt: number;
    owner?: unknown;
  },
  log: Logger,
): Promise<void> {
  const peerPhone = peerToPhone(ev.peer);
  // Quem está na linha. O upstream manda em TODO `call-status`;
  const dono = donoValido(ev.owner);
  // O SENTIDO NÃO VEM NO EVENTO. `call-status` sai do broker com
  // `type, sessionId, id, owner, status, peer, startedAt, peerName …
  const declarada = ev.direction === 'outbound' || ev.direction === 'inbound';
  const direction: 'inbound' | 'outbound' = declarada
    ? (ev.direction as 'inbound' | 'outbound')
    : dono
      ? 'outbound'
      : 'inbound';

  // O peer do WhatsApp vem em DÍGITOS PUROS ("5511999998888");
  const { rows } = await pool.query<{ contact_id: string | null }>(
    `insert into voice_calls
       (organization_id, channel_session_id, contact_id, wacalls_call_id, direction,
        peer_phone, status, started_at, owner_user_id, answered_at)
     values ($1, $2, ${CONTATO_DO_PEER('$1', '$5', '$10')},
             $3, $4, $5, $6, to_timestamp($7 / 1000.0), $8,
             -- Tambem no INSERT, e nao so no caminho de conflito: nem toda
             -- chamada passa por 'ringing' antes de 'connected'. Ligacao de
             -- SAIDA ja nasce conectando, e a ponte reconecta com backoff, entao
             -- o primeiro evento que ela ve pode ser o 'connected'. Sem esta
             -- linha, essas chamadas nasciam com answered_at nulo e NUNCA
             -- contavam como atendidas: nao entravam nas metricas do atendente,
             -- nao quebravam o silencio do negocio, e a de saida ainda virava
             -- "chamada perdida" no aviso da Central quando desligasse.
             case when $6 = 'connected' then now() else null end)
     on conflict (organization_id, wacalls_call_id) do update
       set status = excluded.status,
           direction = case when $9 then excluded.direction else voice_calls.direction end,
           contact_id = coalesce(voice_calls.contact_id, excluded.contact_id),
           -- coalesce e nao excluded: o dono e gravado pela rota de atender
           -- (que sabe QUEM clicou) antes de o SSE chegar, e um evento posterior
           -- sem owner nao pode apagar essa informacao.
           owner_user_id = coalesce(voice_calls.owner_user_id, excluded.owner_user_id),
           answered_at = case
             when voice_calls.answered_at is null and excluded.status = 'connected'
               then now()
             else voice_calls.answered_at
           end,
           updated_at = now()
     returning contact_id`,
    [
      sess.organizationId,
      sess.channelSessionId,
      ev.id,
      direction,
      peerPhone,
      ev.status,
      ev.startedAt,
      dono,
      declarada,
      phoneLookupVariants(peerPhone),
    ],
  );
  log.info('wacalls: call-status', {
    channel_session_id: sess.channelSessionId,
    wacalls_call_id: ev.id,
    status: ev.status,
  });

  const contactId = rows[0]?.contact_id ?? null;
  if (ev.status === 'connected' && contactId) {
    await calarIaDuranteALigacao(pool, sess.organizationId, contactId);
    log.info('wacalls: IA calada enquanto a ligação está de pé', { contact_id: contactId });
  }
}

/**
 * Bloqueado na ligação (WaCalls): a linha continua gravada, mas chamada de
 * bloqueado não abre aviso na Central, e a PERDIDA não carimba a timeline (a …
 */
async function contatoEstaBloqueado(
  pool: pg.Pool,
  organizationId: string,
  contactId: string,
): Promise<boolean> {
  try {
    // Contato pessoal (spec 21) sai da operação do mesmo jeito: sem aviso na
    // Central e sem carimbo de perdida na timeline.
    const { rows } = await pool.query<{ is_blocked: boolean | null }>(
      `select (is_blocked or is_personal) as is_blocked from contacts where organization_id = $1 and id = $2`,
      [organizationId, contactId],
    );
    return rows[0]?.is_blocked === true;
  } catch {
    return false;
  }
}

async function handleCallEnded(
  pool: pg.Pool,
  sess: WacallsSessionMap,
  ev: { id: string; reason: string; endedAt: number; owner?: unknown },
  log: Logger,
): Promise<void> {
  const { rows } = await pool.query<{
    id: string;
    contact_id: string | null;
    started_at: string;
    answered_at: string | null;
    peer_phone: string;
    owner_user_id: string | null;
    direction: 'inbound' | 'outbound';
  }>(
    `update voice_calls
        set status = 'ended', end_reason = $3, ended_at = to_timestamp($4 / 1000.0),
            owner_user_id = coalesce(owner_user_id, $5),
            duration_ms = case
              when answered_at is not null then $4 - (extract(epoch from answered_at) * 1000)::bigint
              else null
            end,
            updated_at = now()
      where organization_id = $1 and wacalls_call_id = $2
      returning id, contact_id, started_at, answered_at, peer_phone, owner_user_id, direction`,
    [sess.organizationId, ev.id, ev.reason, ev.endedAt, donoValido(ev.owner)],
  );
  const row = rows[0];
  if (!row) {
    log.warn('wacalls: call-ended sem linha correspondente em voice_calls', {
      wacalls_call_id: ev.id,
    });
    return;
  }

  const atendida = !!row.answered_at;
  const recebida = row.direction === 'inbound';

  // Desligou: a IA volta a falar. Antes de qualquer outra coisa — se a linha
  // abaixo falhar, o pior desfecho é um aviso que não nasceu, não uma conversa …
  if (row.contact_id) {
    await devolverAVozDaIa(pool, sess.organizationId, row.contact_id);
  }

  // Perdida = RECEBIDA e nunca atendida. `end_reason` do upstream não distingue
  // "tocou e ninguém pegou" de "operador recusou" — para o inbox os dois merecem …
  const bloqueado = row.contact_id
    ? await contatoEstaBloqueado(pool, sess.organizationId, row.contact_id)
    : false;
  if (bloqueado) {
    log.info('wacalls: call-ended de bloqueado, sem aviso', {
      contact_id: row.contact_id,
      answered: atendida,
    });
  }
  if (!atendida && recebida && !bloqueado) {
    await pool.query(
      `insert into agent_inbox_items (organization_id, kind, severity, title, body, ref_kind, ref_id)
       values ($1, 'voice_call_missed', 'warn', $2, $3, $4, $5)`,
      [
        sess.organizationId,
        `Missed call from ${row.peer_phone}`,
        motivoDaChamadaEmPortugues(ev.reason),
        row.contact_id ? 'contact' : null,
        row.contact_id,
      ],
    );
  }

  // `status` EXPLÍCITO. Este é evento de REGISTRO, não comando:
  await pool.query(
    `insert into event_log (organization_id, event_type, entity_kind, entity_id, status, payload)
     values ($1, 'voice_call.ended', 'voice_call', $2, 'done', $3)`,
    [
      sess.organizationId,
      row.id,
      JSON.stringify({ wacalls_call_id: ev.id, end_reason: ev.reason, answered: atendida }),
    ],
  );

  // Bloqueado: a ligação ATENDIDA aconteceu e fica no histórico;
  const recusadaDeBloqueado = bloqueado && recebida && !atendida;
  if (row.contact_id && !recusadaDeBloqueado) {
    const result = await emitAgentActivityForContact({
      pool,
      organizationId: sess.organizationId,
      contactId: row.contact_id,
      // DOIS tipos, e a diferença não é cosmética: `voice_call` entra na lista
      // positiva de `fn_update_last_activity_at` (migration 0079) e portanto …
      type: atendida ? 'voice_call' : recebida ? 'voice_call_missed' : 'voice_call_unanswered',
      reason: atendida
        ? 'Voice call answered'
        : recebida
          ? `Missed voice call — ${motivoDaChamadaEmPortugues(ev.reason)}`
          : `Voice call unanswered — ${motivoDaChamadaEmPortugues(ev.reason)}`,
      sourceModule: 'voice_calls',
      sourceId: row.id,
      // Quem atendeu assina. Sem isto a linha caía em `webhook_source` →
      // `actor_kind='system'`, e a linha do tempo do negócio dizia "Sistema" …
      usuarioId: row.owner_user_id,
      payload: { end_reason: ev.reason, answered: atendida },
    });
    if (!result.routed) {
      log.info('wacalls: call-ended sem lead aberto, sem atividade', {
        contact_id: row.contact_id,
        reason: result.reason,
      });
    }
  }
}

/** Uma linha SSE `data: {...}` já sem o prefixo — parseada e despachada. */
export async function despacharEventoWacalls(
  pool: pg.Pool,
  cache: Map<string, WacallsSessionMap>,
  raw: string,
  log: Logger,
): Promise<void> {
  let ev: Record<string, unknown>;
  try {
    ev = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return;
  }
  const type = ev['type'];
  if (type === 'call-list') {
    // O snapshot que o broker manda a todo assinante NOVO — isto é, a cada
    // reconexão desta ponte.
    const calls = Array.isArray(ev['calls']) ? (ev['calls'] as Record<string, unknown>[]) : [];
    for (const c of calls) {
      if (typeof c['sessionId'] !== 'string' || typeof c['callId'] !== 'string') {
        // Forma inesperada é informação, não silêncio: se o upstream renomear
        // a chave, esta linha é o único rastro de que a reconexão parou de …
        log.warn('wacalls: registro do call-list fora do formato', {
          chaves: Object.keys(c).join(',').slice(0, 200),
        });
        continue;
      }
      if (c['status'] === 'ended') continue;
      // Um registro que lança não derruba o lote: no incremental 1 evento é 1
      // linha, e o snapshot precisa da mesma granularidade.
      try {
        const sess = await resolveSession(pool, cache, c['sessionId']);
        if (!sess) continue;
        await handleCallStatus(
          pool,
          sess,
          {
            id: c['callId'],
            status: String(c['status']),
            peer: String(c['peer'] ?? ''),
            direction: typeof c['direction'] === 'string' ? c['direction'] : undefined,
            startedAt: typeof c['startedAt'] === 'number' ? c['startedAt'] : Date.now(),
            owner: c['owner'],
          },
          log,
        );
      } catch (err) {
        log.error('wacalls: registro do call-list falhou ao reconciliar', {
          wacalls_call_id: c['callId'],
          error: (err instanceof Error ? err.message : String(err)).slice(0, 300),
        });
      }
    }
    return;
  }
  const sessionId = ev['sessionId'];
  if (typeof type !== 'string' || typeof sessionId !== 'string') return;
  // `session-list` é snapshot pro client React do próprio WaCalls — a
  // `auth-state` incremental já diz tudo o que o banco precisa.
  if (type === 'session-list') return;

  const sess = await resolveSession(pool, cache, sessionId);
  if (!sess) return; // sessão de outra instalação/teste — não é nossa

  switch (type) {
    case 'incoming': {
      // A ÚNICA fonte de "recebida" que o upstream emite por nome, uma vez por
      // ligação (`wireCall` → `OnIncoming`:
      const id = ev['id'];
      const peer = ev['peer'];
      if (typeof id !== 'string' || !id || typeof peer !== 'string' || !peer) {
        log.warn('wacalls: incoming fora do formato', { chaves: Object.keys(ev).join(',').slice(0, 200) });
        return;
      }
      const peerPhone = peerToPhone(peer);
      await pool.query(
        `insert into voice_calls
           (organization_id, channel_session_id, contact_id, wacalls_call_id, direction,
            peer_phone, status, started_at)
         values ($1, $2, ${CONTATO_DO_PEER('$1', '$4', '$6')},
                 $3, 'inbound', $4, 'ringing', to_timestamp($5 / 1000.0))
         on conflict (organization_id, wacalls_call_id) do update
           set direction = 'inbound', updated_at = now()
           where voice_calls.direction is distinct from 'inbound'`,
        [
          sess.organizationId,
          sess.channelSessionId,
          id,
          peerPhone,
          typeof ev['offeredAt'] === 'number' ? ev['offeredAt'] : Date.now(),
          phoneLookupVariants(peerPhone),
        ],
      );
      return;
    }
    case 'auth-state':
      await handleAuthState(pool, sess, ev as { paired: boolean; state: string; qr?: string }, log);
      return;
    case 'call-status':
      await handleCallStatus(
        pool,
        sess,
        ev as {
          id: string;
          status: string;
          peer: string;
          direction?: string;
          startedAt: number;
          owner?: unknown;
        },
        log,
      );
      return;
    case 'call-ended':
      await handleCallEnded(
        pool,
        sess,
        ev as { id: string; reason: string; endedAt: number; owner?: unknown },
        log,
      );
      return;
    default:
      // session-qr / incoming-claimed / call-quality…: pura notificação de UI
      // (§5.2/§5.1 da spec) — sem escrita no banco.
      return;
  }
}

/** Lê a stream SSE linha a linha até fechar/errar; devolve quando o corpo acaba. */
async function pumpSse(
  res: Response,
  pool: pg.Pool,
  cache: Map<string, WacallsSessionMap>,
  log: Logger,
  signal: AbortSignal,
): Promise<void> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) return;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload) continue;
        try {
          await despacharEventoWacalls(pool, cache, payload, log);
        } catch (err) {
          log.error('wacalls: evento falhou ao processar', {
            error: (err instanceof Error ? err.message : String(err)).slice(0, 300),
          });
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * Loop de vida: conecta, bombeia até cair, reconecta com backoff exponencial
 * (teto `maxBackoffMs`). Sai só quando `signal` aborta (shutdown do worker).
 */
export async function runVoiceCallsBridgeLoop(
  pool: pg.Pool,
  cfg: WacallsBridgeConfig,
  log: Logger,
  signal: AbortSignal,
): Promise<void> {
  const cache = new Map<string, WacallsSessionMap>();
  let backoffMs = 1000;

  while (!signal.aborted) {
    try {
      const res = await fetch(`${cfg.baseUrl}/api/events`, {
        headers: {
          'X-Client-Id': 'deskcomm-worker',
          Authorization: `Bearer ${cfg.apiToken.trim()}`,
        },
        signal,
      });
      if (!res.ok || !res.body) {
        throw new Error(`wacalls_events_${res.status}`);
      }
      log.info('wacalls: conectado ao stream de eventos', {});
      backoffMs = 1000; // conexão boa — reseta o backoff
      await pumpSse(res, pool, cache, log, signal);
      if (signal.aborted) return;
      log.warn('wacalls: stream de eventos caiu, reconectando', {});
    } catch (err) {
      if (signal.aborted) return;
      log.error('wacalls: conexão ao stream de eventos falhou', {
        error: (err instanceof Error ? err.message : String(err)).slice(0, 200),
        next_retry_ms: backoffMs,
      });
    }
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, backoffMs);
      signal.addEventListener('abort', () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
    });
    backoffMs = Math.min(backoffMs * 2, cfg.maxBackoffMs);
  }
}
