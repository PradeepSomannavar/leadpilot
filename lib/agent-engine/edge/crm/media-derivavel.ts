
import type pg from 'pg';

import { DERIVATION_FINISHED, DERIVABLE_TYPES } from '@/lib/messaging/media/derivable';
import { ISO_8601_ANCHOR } from '@/lib/messaging/media/read-deferred';

export interface PendingDerivableMedia {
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
  if (typeof m.type !== 'string' || !DERIVABLE_TYPES.has(m.type)) return false;
  if (DERIVATION_FINISHED.has(typeof m.media_derived_status === 'string' ? m.media_derived_status : '')) {
    return false;
  }
  return arrivalInstant(m.quando) !== null;
}


export async function pendingDerivableMedia(
  pool: pg.Pool,
  input: { organizationId: string; conversationId: string },
): Promise<PendingDerivableMedia | null> {
  const { rows } = await pool.query<{
    type: string;
    media_derived_status: string | null;
    quando: string | Date;
  }>(
    `select type, media_derived_status,
            case when coalesce(metadata->>'derivation_requested_at', '') !~ $4 then created_at
                 when (metadata->>'derivation_requested_at')::timestamptz > now() then created_at
                 else (metadata->>'derivation_requested_at')::timestamptz
            end as quando
       from messages
      where organization_id = $1
        and conversation_id = $2
        and (direction = 'inbound' or metadata ? 'derivation_requested_at')
        and type = any($3::text[])
        and media_url is not null
      order by quando desc
      limit 20`,


    [input.organizationId, input.conversationId, [...DERIVABLE_TYPES], ISO_8601_ANCHOR],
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
