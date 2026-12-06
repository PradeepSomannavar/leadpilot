
import type pg from 'pg';

import { canonicalWahaExternalId, chatIdFromWaMessageId, parseWahaMessageId, wahaEchoExternalIds } from '@/lib/waha/message-id';
import { messageIndividualChat, doesChatStillBelongToRecord } from '@/lib/waha/ultima-recebida';
import { readTestNumbers, canNumberTest, isPreGoLiveActive } from '@/lib/ai/elegibilidade/pre-go-live';
import { channelDisabled } from '@/lib/channels/desativado';

import type { Logger } from '../../obs/logger';

export interface WatchdogConfig {
  wahaBaseUrl: string;
  wahaApiKey: string;

  intervalMs: number;

  redriveMinAgeMs: number;

  redriveBatchSize: number;

  redriveSpacingMs: number;
}

interface WahaSession {
  name: string;
  status: string;
}


export function shouldResumeSession(status: string): boolean {
  return status.toUpperCase() === 'STOPPED';
}

async function startWahaSession(cfg: WatchdogConfig, name: string): Promise<boolean> {
  try {
    const res = await fetch(
      `${cfg.wahaBaseUrl}/api/sessions/${encodeURIComponent(name)}/start`,
      {
        method: 'POST',
        headers: { 'X-Api-Key': cfg.wahaApiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
        signal: AbortSignal.timeout(15_000),
      },
    );

    return res.ok || res.status === 422 || res.status === 409;
  } catch {
    return false;
  }
}

async function fetchWahaSessions(cfg: WatchdogConfig): Promise<WahaSession[] | null> {
  try {
    const res = await fetch(`${cfg.wahaBaseUrl}/api/sessions?all=true`, {
      headers: { 'X-Api-Key': cfg.wahaApiKey },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as WahaSession[];
    return Array.isArray(data) ? data : null;
  } catch {
    return null; // WAHA fora: tick pula (transiente) — nunca derruba o worker
  }
}


export async function reconcileSessions(
  pool: pg.Pool,
  cfg: WatchdogConfig,
  log: Logger,
  signal?: AbortSignal,
): Promise<number> {
  if (signal?.aborted) return 0;
  const sessions = await fetchWahaSessions(cfg);
  if (sessions === null) {
    log.warn('watchdog: WAHA indisponível — tick de reconciliação pulado', {});
    return 0;
  }
  let fixed = 0;
  for (const s of sessions) {
    if (signal?.aborted) break;
    const wahaStatus = (s.status ?? '').toUpperCase();


    const { rows: ourItems } = await pool.query<{ id: string; status: string }>(


      `select cs.id, cs.status from channel_sessions cs
       where cs.waha_session_name = $1 and to_jsonb(cs) ->> 'archived_at' is null`,
      [s.name],
    );
    if (signal?.aborted) break;
    if (ourItems.length === 0) continue;

    let nextStatus = wahaStatus;
    if (shouldResumeSession(wahaStatus)) {
      const started = await startWahaSession(cfg, s.name);
      if (started) {
        nextStatus = 'STARTING';
        // O info sai só quando o espelho REALMENTE muda (logo abaixo, no
        // `returning`). Aqui ele sairia a cada tick de 60 s enquanto a sessão
        // continuasse parada — 1440 linhas por dia repetindo a mesma boa
        // notícia é o caminho mais curto para o operador parar de ler o log.
      }
    }




    if (ourItems.every((ours) => ours.status === nextStatus)) continue;



    const { rows } = await pool.query<{ id: string; status: string }>(
      `update channel_sessions
          set status = $2, updated_at = now()
        where waha_session_name = $1
          and to_jsonb(channel_sessions) ->> 'archived_at' is null
          and status is distinct from $2
       returning id, status`,
      [s.name, nextStatus],
    );
    for (const row of rows) {
      fixed += 1;
      log.warn('watchdog: espelho de sessão reconciliado com o WAHA real', {
        channel_session_id: row.id,
        waha_session: s.name,
        status: nextStatus,
      });
    }
  }
  return fixed;
}

interface QueuedRow {
  id: string;
  organization_id: string;

  conversation_id: string;

  contact_id: string | null;
  body: string | null;
  waha_session_name: string;
  wa_identity: string | null;
  wa_lid: string | null;
  phone_number: string | null;
  is_group: boolean;
  group_chat_id: string | null;
}


function chatIdOf(m: QueuedRow, lastReceived: string | null): string | null {
  if (m.is_group && m.group_chat_id) return m.group_chat_id;
  if (lastReceived) return lastReceived;
  if (m.wa_lid) return `${m.wa_lid}@lid`;
  if (m.wa_identity?.startsWith('lid:')) return `${m.wa_identity.slice(4)}@lid`;
  if (m.wa_identity?.startsWith('phone:+')) return `${m.wa_identity.slice(7)}@c.us`;
  if (m.phone_number) return `${m.phone_number.replace('+', '')}@c.us`;
  return null;
}


async function lastContactInbound(
  pool: pg.Pool,
  m: QueuedRow,
  log: Logger,
): Promise<string | null> {
  if (m.is_group || !m.contact_id) return null;
  try {
    const { rows: extras } = await pool.query<{ phone_number: string }>(
      `select phone_number from contact_phones
       where organization_id = $1 and contact_id = $2`,
      [m.organization_id, m.contact_id],
    );
    if (extras.length === 0) return null;
    const { rows: receivedItems } = await pool.query<{ external_id: string | null }>(
      `select external_id from messages
       where organization_id = $1 and conversation_id = $2
         and direction = 'inbound' and external_id is not null
       order by created_at desc
       limit 1`,
      [m.organization_id, m.conversation_id],
    );
    const externalId = receivedItems[0]?.external_id;
    if (!externalId) return null;
    const chat = messageIndividualChat(chatIdFromWaMessageId(externalId));
    if (!chat) return null;
    return doesChatStillBelongToRecord(chat, [m.phone_number, ...extras.map((e) => e.phone_number)]) ? chat : null;
  } catch (err) {

    log.warn('watchdog: endereço da última recebida indisponível; segue pela regra de hoje', {
      organization_id: m.organization_id,
      error: (err instanceof Error ? err.message : String(err)).slice(0, 120),
    });
    return null;
  }
}


async function markRedriveSent(
  pool: pg.Pool,
  m: QueuedRow,
  externalId: string | null,
): Promise<boolean> {
  const canonical = externalId === null ? null : canonicalWahaExternalId(externalId);
  try {
    await pool.query(
      `update messages
       set status = 'sent', ack = 0,
           external_id = coalesce($2, external_id),
           metadata = metadata || '{"redrive":"watchdog"}'::jsonb
       where id = $1 and organization_id = $3 and status = 'queued'`,
      [m.id, canonical, m.organization_id],
    );
    return false;
  } catch (err) {
    if ((err as { code?: unknown }).code !== '23505') throw err;
    await pool.query(
      `update messages
       set status = 'sent', ack = 0,
           metadata = metadata || '{"redrive":"watchdog"}'::jsonb
       where id = $1 and organization_id = $2 and status = 'queued'`,
      [m.id, m.organization_id],
    );
    return true;
  }
}


async function removeRedriveEcho(
  pool: pg.Pool,
  m: QueuedRow,
  externalId: string,
  chatId: string,
  log: Logger,
): Promise<void> {
  try {
    await pool.query(
      `delete from messages
       where organization_id = $1
         and conversation_id = $2
         and sent_via = 'external_device'
         and external_id = any($3::text[])
         and id <> $4`,
      [m.organization_id, m.conversation_id, wahaEchoExternalIds(externalId, chatId), m.id],
    );
  } catch (err) {
    log.warn('watchdog: não consegui remover o eco da mensagem reenviada', {
      message_id: m.id,
      error: (err instanceof Error ? err.message : String(err)).slice(0, 120),
    });
  }
}


async function stampExternalIdAfterEcho(
  pool: pg.Pool,
  m: QueuedRow,
  externalId: string,
  log: Logger,
): Promise<void> {
  try {
    await pool.query(
      `update messages set external_id = $2
       where id = $1 and organization_id = $3 and external_id is null`,
      [m.id, canonicalWahaExternalId(externalId), m.organization_id],
    );
  } catch (err) {
    log.warn('watchdog: mensagem reenviada ficou sem id — o eco ainda o ocupa', {
      message_id: m.id,
      error: (err instanceof Error ? err.message : String(err)).slice(0, 120),
    });
  }
}


export async function redriveQueued(
  pool: pg.Pool,
  cfg: WatchdogConfig,
  log: Logger,
  signal?: AbortSignal,
): Promise<number> {
  const { rows } = await pool.query<QueuedRow>(
    `select m.id, m.organization_id, m.conversation_id, m.contact_id, m.body, s.waha_session_name,
            c.wa_identity, c.wa_lid, c.phone_number, v.is_group, v.group_chat_id
     from messages m
     join channel_sessions s on s.id = m.channel_session_id and s.organization_id = m.organization_id
     join conversations v on v.id = m.conversation_id and v.organization_id = m.organization_id
     join contacts c on c.id = m.contact_id and c.organization_id = m.organization_id
     where m.sent_via in ('ai', 'automation', 'system') and m.status = 'queued'
       and s.status = 'WORKING'
       and c.is_blocked = false
       -- ─── Só as sessões que ESTE resgate consegue alcançar ───────────────
       --
       -- Este worker fala um transporte só, direto, e não resolve adapter: ele
       -- e processo separado, com pg cru, sem o seam. Sem este filtro a
       -- consulta trazia mensagem de QUALQUER canal e postava com
       -- session nula — a coluna e nula fora deste transporte. Na melhor
       -- hipótese o provedor recusa e a mensagem fica presa para sempre com um
       -- warn por tique; na pior, um envio sai pelo número errado.
       --
       -- Deixar de fora NÃO é resolver: é parar de fazer a coisa errada. Quem
       -- conta as que ficaram sem resgate é o bloco logo abaixo — silêncio aqui
       -- é o que fez este defeito durar.
       and s.waha_session_name is not null
       and m.created_at < now() - make_interval(secs => $1 / 1000.0)
     order by m.created_at
     limit $2`,
    [cfg.redriveMinAgeMs, cfg.redriveBatchSize],
  );



  const { rows: outOfScope } = await pool.query<{ n: string }>(
    `select count(*)::text as n
     from messages m
     join channel_sessions s on s.id = m.channel_session_id
     where m.sent_via in ('ai', 'automation', 'system') and m.status = 'queued'
       and s.status = 'WORKING'
       and s.waha_session_name is null
       and m.created_at < now() - make_interval(secs => $1 / 1000.0)`,
    [cfg.redriveMinAgeMs],
  );
  const stuck = Number(outOfScope[0]?.n ?? '0');
  if (stuck > 0) {
    log.warn('watchdog: mensagens presas em canal que este resgate não alcança', {
      quantidade: stuck,
    });
  }

  let sent = 0;
  for (const m of rows) {


    if (signal?.aborted) break;
    const chatId = chatIdOf(m, await lastContactInbound(pool, m, log));
    if (chatId === null || m.body === null) {
      log.warn('watchdog: queued sem destino/corpo — pulada', { message_id: m.id });
      continue;
    }

    let alreadySent = false;
    try {

      const { rows: access } = await pool.query<{ metadata: unknown; phone_number: string | null; operante: boolean }>(
        `select s.metadata, c.phone_number, public.fn_org_operante(m.organization_id) as operante
         from messages m
         join channel_sessions s on s.id = m.channel_session_id and s.organization_id = m.organization_id
         join contacts c on c.id = m.contact_id and c.organization_id = m.organization_id
         where m.id = $1 and m.organization_id = $2 and m.status = 'queued'`,
        [m.id, m.organization_id],
      );


      if (signal?.aborted) break;
      const current = access[0];
      if (!current) continue;


      if (current.operante !== true) {
        await pool.query(
          `update messages set status = 'failed', error_code = 'org_suspensa',
             error_message = 'Envio automático bloqueado: a organização está suspensa.'
           where id = $1 and organization_id = $2 and status = 'queued'`,
          [m.id, m.organization_id],
        );
        log.info('watchdog: reenvio bloqueado — organização não operante', { message_id: m.id });
        continue;
      }

      if (channelDisabled(current.metadata)) {
        await pool.query(
          `update messages set status = 'failed', error_code = 'channel_disabled',
             error_message = 'Este canal está desativado. Reative-o na Central de Conexões para voltar a enviar.'
           where id = $1 and organization_id = $2 and status = 'queued'`,
          [m.id, m.organization_id],
        );
        log.info('watchdog: reenvio bloqueado — canal pausado', { message_id: m.id });
        continue;
      }
      if (isPreGoLiveActive(current.metadata) && !canNumberTest(current.phone_number ?? '', readTestNumbers(current.metadata))) {
        await pool.query(
          `update messages set status = 'failed', error_code = 'pre_go_live',
             error_message = 'Envio automático bloqueado pelo modo de teste do canal.'
           where id = $1 and organization_id = $2 and status = 'queued'`,
          [m.id, m.organization_id],
        );
        log.info('watchdog: reenvio bloqueado pelo modo de teste', { message_id: m.id });
        continue;
      }
      const res = await fetch(`${cfg.wahaBaseUrl}/api/sendText`, {
        method: 'POST',
        headers: { 'X-Api-Key': cfg.wahaApiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: m.waha_session_name, chatId, text: m.body }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        log.warn('watchdog: redrive falhou no WAHA — mantida queued para o próximo tick', {
          message_id: m.id,
          status_code: res.status,
        });
        continue;
      }
      alreadySent = true;
      const data = (await res.json().catch(() => null)) as unknown;
      const externalId = parseWahaMessageId(data);


      const idTakenByEcho = await markRedriveSent(pool, m, externalId);
      if (externalId !== null) {


        await removeRedriveEcho(pool, m, externalId, chatId, log);
        if (idTakenByEcho) await stampExternalIdAfterEcho(pool, m, externalId, log);
      }
      sent += 1;
      log.info('watchdog: mensagem presa reenviada', { message_id: m.id, has_external_id: externalId !== null });
    } catch (err) {
      const error = (err instanceof Error ? err.message : String(err)).slice(0, 120);
      if (alreadySent) {


        log.error('watchdog: a mensagem SAIU para o cliente e o banco não registrou — o próximo tick pode reenviar', {
          message_id: m.id,
          error: error,
        });
      } else {
        log.warn('watchdog: redrive com erro transiente — mantida queued', {
          message_id: m.id,
          error: error,
        });
      }
    }

    await new Promise<void>((resolve) => {
      if (signal?.aborted) {
        resolve();
        return;
      }
      const finish = (): void => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', finish);
        resolve();
      };
      const timer = setTimeout(finish, cfg.redriveSpacingMs + Math.random() * cfg.redriveSpacingMs);
      signal?.addEventListener('abort', finish, { once: true });
    });
  }
  return sent;
}


export async function runSessionWatchdogLoop(
  pool: pg.Pool,
  cfg: WatchdogConfig,
  log: Logger,
  signal: AbortSignal,
): Promise<void> {
  while (!signal.aborted) {
    try {
      const fixed = await reconcileSessions(pool, cfg, log, signal);


      if (signal.aborted) break;
      const redriven = await redriveQueued(pool, cfg, log, signal);
      if (fixed + redriven > 0) {
        log.info('watchdog: tick com ação', { reconciled: fixed, redriven });
      }
    } catch (err) {
      log.error('watchdog: tick falhou', {
        error: (err instanceof Error ? err.message : String(err)).slice(0, 200),
      });
    }


    if (signal.aborted) break;
    await new Promise<void>((resolve) => {

      const finish = (): void => {
        clearTimeout(timer);
        signal.removeEventListener('abort', finish);
        resolve();
      };
      const timer = setTimeout(finish, cfg.intervalMs);
      signal.addEventListener('abort', finish, { once: true });
    });
  }
}
