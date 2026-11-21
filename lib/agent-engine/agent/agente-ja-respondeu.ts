/**
 * O AGENTE QUE VAI RESPONDER JÁ FALOU NESTE ATENDIMENTO? — a âncora do "já
 * engajado" que o filtro de palavra-chave lê (#3142).
 */
import type pg from 'pg';

type Queryable = Pick<pg.Pool, 'query'>;

export interface AlvoDoEngajamento {
  organizationId: string;
  conversationId: string;
  /** `ai_agents.id` do agente que vai responder ESTE turno (`config.agentId`). */
  agentId: string;
}

/**
 * `true` quando ESTE agente já enviou algo neste atendimento — a âncora do
 * portão do filtro de palavra-chave (#3142).
 */
export async function agenteJaRespondeuNoAtendimento(
  db: Queryable,
  alvo: AlvoDoEngajamento,
): Promise<boolean> {
  const { rows } = await db.query<{ respondeu: boolean }>(
    `select exists (
       select 1
         from messages m
         join conversations c
           on c.organization_id = m.organization_id and c.id = m.conversation_id
        where m.organization_id = $1
          and m.conversation_id = $2
          and m.direction = 'outbound'
          and m.sent_via = 'ai'
          and m.metadata->>'ai_actor_id' = $3
          and m.status <> 'failed'
          and (c.service_started_at is null or m.sent_at >= c.service_started_at)
     ) as respondeu`,
    [alvo.organizationId, alvo.conversationId, alvo.agentId],
  );
  return rows[0]?.respondeu === true;
}
