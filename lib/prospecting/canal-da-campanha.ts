import type pg from "pg";
import { ProspectingError } from "./provider";

/** O NÚMERO DE WHATSAPP DE UMA CAMPANHA DE PROSPECÇÃO (issue #3896). */
export function canalDaCampanha(c: {
  channel_session_id?: string | null;
  config?: unknown;
}): string | null {
  if (c.channel_session_id) return c.channel_session_id;
  const bruto = (c.config as { channel_session_id?: unknown } | null)?.channel_session_id;
  return typeof bruto === "string" && bruto ? bruto : null;
}

/** UMA CAMPANHA EM ANDAMENTO POR NÚMERO (issue #3896). */
export async function assertCanalLivre(
  db: pg.PoolClient,
  org: string,
  campaignId: string,
  channelSessionId: string | null,
) {
  // Sem número não há o que comparar: rascunho nunca iniciado tem `config`
  // nulo, e é o `validateConfig` do `start` que exige o número de quem vai …
  if (!channelSessionId) return;
  const ocupada = (
    await db.query<{ id: string; name: string }>(
      "select id,name from prospecting_campaigns where organization_id=$1 and channel_session_id=$2 and status='running' and id<>$3 order by created_at,id limit 1",
      [org, channelSessionId, campaignId],
    )
  ).rows[0];
  if (!ocupada) return;
  throw new ProspectingError(
    `The chosen connection already has a campaign in progress ("${ocupada.name}"). Pause that campaign to use the same number in another.`,
    409,
    "campanha",
    "prospecting_channel_busy",
    { campaign_id: ocupada.id, campaign_name: ocupada.name },
  );
}
