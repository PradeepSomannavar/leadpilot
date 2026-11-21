/** O caminho de VOLTA de um canal: reconectar é ressuscitar. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";

import { ARCHIVED_AT, queryTolerantToMissingArchived, type DbErrorLike } from "./archived";

/** O canal, sempre por (organização, id) — tenancy explícita mesmo sob o admin. */
export interface ChannelSessionTarget {
  organizationId: string;
  channelSessionId: string;
  /** `archived_at` como o chamador ACABOU de ler, antes deste update. */
  archivedAt: string | null | undefined;
}

/** Quem pediu a volta. Sem ator, a entrada de auditoria não serviria de trilha. */
export interface ChannelReactivationActor {
  userId: string;
  requestId?: string | null;
  /** O que faz quem lê o histórico reconhecer o canal (provider, número…). */
  metadata?: Record<string, unknown>;
}

/**
 * Aplica `patch` ao canal, o traz de volta à vida no MESMO update e registra a
 * ressurreição.
 */
export async function reactivateChannelSession(
  db: SupabaseClient,
  target: ChannelSessionTarget,
  patch: Record<string, unknown>,
  actor: ChannelReactivationActor,
): Promise<{ error: DbErrorLike | null; schemaOutdated: boolean; reactivated: boolean }> {
  const aplicar = (corpo: Record<string, unknown>) =>
    db
      .from("channel_sessions")
      .update(corpo)
      .eq("organization_id", target.organizationId)
      .eq("id", target.channelSessionId);

  const { error, schemaOutdated } = await queryTolerantToMissingArchived(
    () => aplicar({ ...patch, [ARCHIVED_AT]: null }),
    () => aplicar(patch),
  );

  // Escrita recusada não ressuscitou nada: auditar aqui inventaria uma volta que
  // o banco negou.
  const reactivated = Boolean(target.archivedAt) && !error;
  if (reactivated) {
    // Fire-and-forget, como toda auditoria do repo: falha de trilha não pode
    // derrubar a reconexão de quem está com o número fora do ar.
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
