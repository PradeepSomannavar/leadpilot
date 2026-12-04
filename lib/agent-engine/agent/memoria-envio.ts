
import type pg from 'pg';

type Queryable = Pick<pg.Pool, 'query'>;


const LIMITE_PADRAO = 15;

const WINDOW_DEFAULT_MS = 7 * 24 * 60 * 60 * 1000;

export interface MemoriaEnvioAlvo {
  organizationId: string;
  conversationId: string;
}


export async function corposEnviadosDesdeUltimaInbound(
  db: Queryable,
  target: MemoriaEnvioAlvo,
  opts: { limite?: number; janelaMs?: number } = {},
): Promise<string[]> {
  const limit = opts.limite ?? LIMITE_PADRAO;
  const windowMs = opts.janelaMs ?? WINDOW_DEFAULT_MS;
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
    [target.organizationId, target.conversationId, windowMs, limit],
  );
  const bodies = rows.map((r) => r.body ?? '').filter((b) => b.trim() !== '');
  return bodies;
}
