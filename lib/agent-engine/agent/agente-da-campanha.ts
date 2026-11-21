/** Quem atende quem responde a uma CAMPANHA. */
import type pg from 'pg';

/** Teto de tempo da consulta. */
const TETO_MS = 500;

/** O agente declarado pela campanha que criou ESTA conversa, se houver. */
export async function agenteDaCampanhaDaConversa(
  db: pg.Pool,
  tenantId: string,
  conversationId: string,
): Promise<string | null> {
  try {
    const consulta = db.query<{ agent_id: string | null }>(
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
    // `Promise.race` e não `statement_timeout`: o teto tem de valer também
    // quando a conexão nem chega a ser obtida (pool esgotado), que é …
    const resultado = await Promise.race([
      consulta,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), TETO_MS)),
    ]);
    if (resultado === null) return null;
    return resultado.rows[0]?.agent_id ?? null;
  } catch {
    return null;
  }
}
