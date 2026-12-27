import type pg from "pg";
import { ProspectingError } from "./provider";

export function campaignChannel(c: {
  channel_session_id?: string | null;
  config?: unknown;
}): string | null {
  if (c.channel_session_id) return c.channel_session_id;
  const raw = (c.config as { channel_session_id?: unknown } | null)?.channel_session_id;
  return typeof raw === "string" && raw ? raw : null;
}

export async function assertChannelAvailable(
  db: pg.PoolClient,
  org: string,
  campaignId: string,
  channelSessionId: string | null,
) {
  if (!channelSessionId) return;
  const busy = (
    await db.query<{ id: string; name: string }>(
      "select id,name from prospecting_campaigns where organization_id=$1 and channel_session_id=$2 and status='running' and id<>$3 order by created_at,id limit 1",
      [org, channelSessionId, campaignId],
    )
  ).rows[0];
  if (!busy) return;
  throw new ProspectingError(
    `The chosen connection already has a campaign in progress ("${busy.name}"). Pause that campaign to use the same number in another.`,
    409,
    "campanha",
    "prospecting_channel_busy",
    { campaign_id: busy.id, campaign_name: busy.name },
  );
}
