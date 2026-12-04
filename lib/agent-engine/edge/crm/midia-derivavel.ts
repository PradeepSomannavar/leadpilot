
import type pg from 'pg';

import { DERIVACAO_TERMINADA, TIPOS_DERIVAVEIS } from '@/lib/messaging/media/derivable';
import { ANCORA_ISO_8601 } from '@/lib/messaging/media/leitura-adiada';

export interface MidiaDerivavelPendente {
  type: string;

  status: string | null;

  quando: string;
}


function arrivalInstant(when: unknown): number | null {
  if (typeof when === 'string') {
    const ms = new Date(when).getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (when instanceof Date) {
    const ms = when.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}


function isPending(m: { type?: unknown; media_derived_status?: unknown; quando?: unknown }): boolean {
  if (typeof m.type !== 'string' || !TIPOS_DERIVAVEIS.has(m.type)) return false;
  if (DERIVACAO_TERMINADA.has(typeof m.media_derived_status === 'string' ? m.media_derived_status : '')) {
    return false;
  }
  return arrivalInstant(m.quando) !== null;
}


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


    [input.organizationId, input.conversationId, [...TIPOS_DERIVAVEIS], ANCORA_ISO_8601],
  );
  const pending = rows.find(isPending);
  if (pending === undefined) return null;
  const inMs = arrivalInstant(pending.quando);
  if (inMs === null) return null;
  return {
    type: pending.type,
    status: pending.media_derived_status ?? null,
    quando: new Date(inMs).toISOString(),
  };
}
