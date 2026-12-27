import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";

import { ARCHIVED_AT, queryTolerantToMissingArchived, type DbErrorLike } from "./archived";

export interface ChannelSessionTarget {
  organizationId: string;
  channelSessionId: string;
  archivedAt: string | null | undefined;
}

export interface ChannelReactivationActor {
  userId: string;
  requestId?: string | null;
  metadata?: Record<string, unknown>;
}

export async function reactivateChannelSession(
  db: SupabaseClient,
  target: ChannelSessionTarget,
  patch: Record<string, unknown>,
  actor: ChannelReactivationActor,
): Promise<{ error: DbErrorLike | null; schemaOutdated: boolean; reactivated: boolean }> {
  const apply = (body: Record<string, unknown>) =>
    db
      .from("channel_sessions")
      .update(body)
      .eq("organization_id", target.organizationId)
      .eq("id", target.channelSessionId);

  const { error, schemaOutdated } = await queryTolerantToMissingArchived(
    () => apply({ ...patch, [ARCHIVED_AT]: null }),
    () => apply(patch),
  );

  const reactivated = Boolean(target.archivedAt) && !error;
  if (reactivated) {
    void audit({
      action: "channel.reactivated",
      actorUserId: actor.userId,
      organizationId: target.organizationId,
      resourceType: "channel_session",
      resourceId: target.channelSessionId,
      requestId: actor.requestId ?? null,
      metadata: { ...(actor.metadata ?? {}), archived_at: target.archivedAt },
    });
  }

  return { error: error ?? null, schemaOutdated, reactivated };
}
