/** A MESMA mensagem do cliente não recebe duas respostas do agente. */
import type pg from 'pg';

import { DERIVACAO_TERMINADA, TIPOS_DERIVAVEIS } from '@/lib/messaging/media/derivable';

type Queryable = Pick<pg.Pool, 'query'>;

export interface AlvoDoTurno {
  organizationId: string;
  contactId: string;
  conversationId: string;
  jobId: string;
}

export interface OpcoesDaAnotacao {
  /** A anotação só pode prometer mídia cujo TEXTO já existe (#3845). */
  apenasMidiaComTexto?: boolean;
}

/**
 * Anota no job a inbound mais nova visível AGORA — chamar antes de o turno ler
 * a conversa. Um statement:
 */
export async function anotarUltimaInboundVista(
  db: Queryable,
  alvo: AlvoDoTurno,
  opcoes: OpcoesDaAnotacao = {},
): Promise<void> {
  await db.query(
    `update job_queue
        set payload = payload || jsonb_build_object(
          'ultima_inbound_vista_em',
          (select max(m.created_at) from messages m
            where m.organization_id = $1 and m.conversation_id = $2 and m.direction = 'inbound'
              and ($4::boolean is not true or not (
                m.type = any($5::text[]) and m.media_url is not null
                and coalesce(m.media_derived_status, '') <> all($6::text[])))))
      where organization_id = $1 and id = $3`,
    [
      alvo.organizationId,
      alvo.conversationId,
      alvo.jobId,
      opcoes.apenasMidiaComTexto === true,
      [...TIPOS_DERIVAVEIS],
      [...DERIVACAO_TERMINADA],
    ],
  );
}

/**
 * `true` quando OUTRO turno de resposta deste contato, nesta conversa, viu a
 * inbound mais nova do cliente e enviou resposta. Sem inbound na conversa, `false`.
 */
export async function ultimaInboundJaRespondida(
  db: Queryable,
  alvo: AlvoDoTurno,
): Promise<boolean> {
  const { rows } = await db.query<{ respondida: boolean }>(
    `with ultima as (
       select max(created_at) as em from messages
        where organization_id = $1 and conversation_id = $2 and direction = 'inbound'
     )
     select exists (
       select 1
         from send_ledger s
         join job_queue j on j.id = s.job_id and j.organization_id = s.organization_id
         join messages o on o.id = s.crm_message_id and o.organization_id = s.organization_id
         cross join ultima u
        where s.organization_id = $1
          and s.contact_id = $3
          and s.job_id <> $4
          and s.status in ('accepted', 'queued')
          and j.kind = 'inbound_turn'
          and o.conversation_id = $2
          and u.em is not null
          and (j.payload->>'ultima_inbound_vista_em')::timestamptz >= u.em
     ) as respondida`,
    [alvo.organizationId, alvo.conversationId, alvo.contactId, alvo.jobId],
  );
  return rows[0]?.respondida === true;
}

/** RESPOSTA OBSOLETA — o cliente escreveu de novo enquanto este turno pensava. */
export async function respostaFicouObsoleta(
  db: Queryable,
  alvo: Pick<AlvoDoTurno, 'organizationId' | 'conversationId' | 'jobId'>,
  tetoMs: number,
): Promise<boolean> {
  if (!(tetoMs > 0)) return false;
  const { rows } = await db.query<{ obsoleta: boolean }>(
    `with vista as (
       select (payload->>'ultima_inbound_vista_em')::timestamptz as em
         from job_queue where organization_id = $1 and id = $3
     ),
     ultima_out as (
       select max(created_at) as em from messages
        where organization_id = $1 and conversation_id = $2 and direction = 'outbound'
     ),
     pendente as (
       select min(m.created_at) as em from messages m cross join ultima_out o
        where m.organization_id = $1 and m.conversation_id = $2 and m.direction = 'inbound'
          and (o.em is null or m.created_at > o.em)
     ),
     mais_nova as (
       select created_at as em from messages
        where organization_id = $1 and conversation_id = $2 and direction = 'inbound'
        order by coalesce(sent_at, created_at) desc, created_at desc, id desc
        limit 1
     )
     select coalesce((select m.em > v.em from mais_nova m cross join vista v), false)
            and coalesce((select em from pendente) > now() - ($4 * interval '1 millisecond'), false)
            as obsoleta`,
    [alvo.organizationId, alvo.conversationId, alvo.jobId, tetoMs],
  );
  return rows[0]?.obsoleta === true;
}
