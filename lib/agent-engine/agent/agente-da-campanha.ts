
import type pg from 'pg';


const CAP_MS = 500;


export async function agenteDaCampanhaDaConversa(
  db: pg.Pool,
  tenantId: string,
  conversationId: string,
): Promise<string | null> {
  try {
    const queryLocal = db.query<{ agent_id: string | null }>(
      `select c.agent_id
         from campaign_recipients r
         join campaigns c on c.id = r.campaign_id
        where r.organization_id = $1
          and r.conversation_id = $2
          and c.agent_id is not null
        order by r.sent_at desc nulls last
        limit 1`,
      [tenantId, conversationId],
    );


    const result = await Promise.race([
      queryLocal,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), CAP_MS)),
    ]);
    if (result === null) return null;
    return result.rows[0]?.agent_id ?? null;
  } catch {
    return null;
  }
}
