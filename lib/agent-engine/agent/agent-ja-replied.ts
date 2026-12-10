
import type pg from 'pg';

type Queryable = Pick<pg.Pool, 'query'>;

export interface EngagementTarget {
  organizationId: string;
  conversationId: string;

  agentId: string;
}


export async function agentHasRepliedInCustomerService(
  db: Queryable,
  target: EngagementTarget,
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
    [target.organizationId, target.conversationId, target.agentId],
  );
  return rows[0]?.respondeu === true;
}
