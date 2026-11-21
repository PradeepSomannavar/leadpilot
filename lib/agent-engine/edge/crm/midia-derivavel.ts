/**
 * Qual mídia da conversa ainda está virando TEXTO — a pergunta que decide se uma
 * resposta pode sair já.
 */
import type pg from 'pg';

import { DERIVACAO_TERMINADA, TIPOS_DERIVAVEIS } from '@/lib/messaging/media/derivable';
import { ANCORA_ISO_8601 } from '@/lib/messaging/media/leitura-adiada';

export interface MidiaDerivavelPendente {
  type: string;
  /** `null` = a derivação nem foi pedida ainda; qualquer valor fora de `DERIVACAO_TERMINADA` é pendente. */
  status: string | null;
  /** A âncora de toda espera (ISO 8601): `messages.created_at`, a hora em que a mídia chegou — ou o pedido da leitura, se ela foi reaberta. */
  quando: string;
}

/**
 * O instante de chegada em ms, aceitando as DUAS formas que `pg` devolve para
 * `timestamptz`.
 */
function instanteDeChegada(quando: unknown): number | null {
  if (typeof quando === 'string') {
    const ms = new Date(quando).getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (quando instanceof Date) {
    const ms = quando.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

/**
 * Uma linha só é PENDENTE se der para esperar por ela: tipo derivável (o `where`
 * já filtra, e a checagem aqui é a mesma régua do lado de cá), status fora de …
 */
function ehPendente(m: { type?: unknown; media_derived_status?: unknown; quando?: unknown }): boolean {
  if (typeof m.type !== 'string' || !TIPOS_DERIVAVEIS.has(m.type)) return false;
  if (DERIVACAO_TERMINADA.has(typeof m.media_derived_status === 'string' ? m.media_derived_status : '')) {
    return false;
  }
  return instanteDeChegada(m.quando) !== null;
}

/**
 * A mídia mais RECENTE da conversa que ainda não terminou de virar texto — é ela
 * que a resposta não pode perder — ou `null` quando não há nada pendente.
 */
export async function midiaDerivavelPendente(
  pool: pg.Pool,
  input: { organizationId: string; conversationId: string },
): Promise<MidiaDerivavelPendente | null> {
  const { rows } = await pool.query<{
    type: string;
    media_derived_status: string | null;
    quando: string | Date;
  }>(
    `select type, media_derived_status,
            case when coalesce(metadata->>'derivacao_pedida_em', '') !~ $4 then created_at
                 when (metadata->>'derivacao_pedida_em')::timestamptz > now() then created_at
                 else (metadata->>'derivacao_pedida_em')::timestamptz
            end as quando
       from messages
      where organization_id = $1
        and conversation_id = $2
        and (direction = 'inbound' or metadata ? 'derivacao_pedida_em')
        and type = any($3::text[])
        and media_url is not null
      order by quando desc
      limit 20`,
    // A foto entra mesmo quando o agente da conversa não vê imagens: o turno pode
    // ir a outro agente, que vê.
    [input.organizationId, input.conversationId, [...TIPOS_DERIVAVEIS], ANCORA_ISO_8601],
  );
  const pendente = rows.find(ehPendente);
  if (pendente === undefined) return null;
  const emMs = instanteDeChegada(pendente.quando);
  if (emMs === null) return null;
  return {
    type: pendente.type,
    status: pendente.media_derived_status ?? null,
    quando: new Date(emMs).toISOString(),
  };
}
