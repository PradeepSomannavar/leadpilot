/** Memória de envio para a régua `near-dup.ts` — I/O de banco, irmão da régua pura. */
import type pg from 'pg';

type Queryable = Pick<pg.Pool, 'query'>;

/** Quantas outbound recentes entram na memória (mais recentes primeiro). */
const LIMITE_PADRAO = 15;
/** Janela de tempo: 7 dias — cobre follow-up de promessa sem apelar a resto antigo. */
const JANELA_PADRAO_MS = 7 * 24 * 60 * 60 * 1000;

export interface MemoriaEnvioAlvo {
  organizationId: string;
  conversationId: string;
}

/**
 * Corpos das outbound enviadas a ESTA conversa DESDE a última inbound do cliente
 * (e dentro da janela de tempo), mais recentes primeiro.
 */
export async function corposEnviadosDesdeUltimaInbound(
  db: Queryable,
  alvo: MemoriaEnvioAlvo,
  opts: { limite?: number; janelaMs?: number } = {},
): Promise<string[]> {
  const limite = opts.limite ?? LIMITE_PADRAO;
  const janelaMs = opts.janelaMs ?? JANELA_PADRAO_MS;
  const { rows } = await db.query<{ body: string | null }>(
    `with ultima_inbound as (
       select max(created_at) as em from messages
        where organization_id = $1 and conversation_id = $2 and direction = 'inbound'
     )
     select m.body
       from messages m
       cross join ultima_inbound u
      where m.organization_id = $1
        and m.conversation_id = $2
        and m.direction = 'outbound'
        and m.created_at > coalesce(u.em, '-infinity'::timestamptz)
        and m.created_at > now() - ($3::bigint * interval '1 millisecond')
        and coalesce(m.status, '') <> 'failed'
      order by m.created_at desc
      limit $4`,
    [alvo.organizationId, alvo.conversationId, janelaMs, limite],
  );
  const corpos = rows.map((r) => r.body ?? '').filter((b) => b.trim() !== '');
  return corpos;
}
