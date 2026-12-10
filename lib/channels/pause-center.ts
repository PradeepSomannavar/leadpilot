import type { SupabaseClient } from "@supabase/supabase-js";

import {
  evaluatePauseNotice,
  PAUSED_CHANNEL_KIND,
  PAUSE_NOTICE_TITLE,
  type EvaluatedChannel,
  type OpenPauseItem,
} from "@/lib/channels/paused-channel";
import { logger } from "@/lib/logger";
import type { Idioma } from "@/lib/i18n/idiomas";

export type PauseSyncOutcome =
  | "aberto"
  | "atualizado"
  | "resolvido"
  | "sem_mudanca"
  | "falhou";

interface ChannelTarget {
  id: string;
  organization_id: string;
}

export async function synchronizePauseNotice(
  db: SupabaseClient,
  channel: ChannelTarget,
  context: { autor: string; agora?: Date; idioma?: Idioma },
): Promise<PauseSyncOutcome> {
  try {
    const now = context.agora ?? new Date();

    const { data: itemRaw, error: errorItem } = await db
      .from("agent_inbox_items")
      .select("id, body")
      .eq("organization_id", channel.organization_id)
      .eq("kind", PAUSED_CHANNEL_KIND)
      .eq("status", "open")
      .eq("ref_id", channel.id)
      .limit(1)
      .maybeSingle();
    if (errorItem) {
      logger.warn("[canal-pausado] leitura do aviso aberto falhou", {
        detail: errorItem.message,
        channel_session_id: channel.id,
      });
      return "falhou";
    }
    const item = (itemRaw ?? null) as OpenPauseItem | null;

    const { data: row, error: errorChannel } = await db
      .from("channel_sessions")
      .select("id, organization_id, display_name, phone_number, archived_at, metadata")
      .eq("organization_id", channel.organization_id)
      .eq("id", channel.id)
      .maybeSingle();
    if (errorChannel) {
      logger.warn("[canal-pausado] leitura do canal falhou", {
        detail: errorChannel.message,
        channel_session_id: channel.id,
      });
      return "falhou";
    }

    if (!row) {
      if (!item) return "sem_mudanca";
      return (await close(db, item, resolveBody(item, "the channel was archived")))
        ? "resolvido"
        : "falhou";
    }

    const decision = evaluatePauseNotice(row as EvaluatedChannel, item, {
      autor: context.autor,
      agora: now,
      idioma: context.idioma,
    });

    if (decision.acao === "nada") return "sem_mudanca";

    if (decision.acao === "resolver") {
      return (await close(db, decision.item, decision.corpo)) ? "resolvido" : "falhou";
    }

    if (decision.acao === "atualizar") {
      const { error } = await db
        .from("agent_inbox_items")
        .update({ title: decision.titulo, body: decision.corpo })
        .eq("id", decision.item.id)
        .eq("status", "open");
      if (error) {
        logger.warn("[canal-pausado] atualização do aviso falhou", {
          detail: error.message,
          channel_session_id: channel.id,
        });
        return "falhou";
      }
      return "atualizado";
    }

    const { error } = await db.from("agent_inbox_items").insert({
      organization_id: (row as EvaluatedChannel).organization_id,
      kind: PAUSED_CHANNEL_KIND,
      severity: "warn",
      title: decision.titulo,
      body: decision.corpo,
      ref_kind: "channel_session",
      ref_id: channel.id,
    });
    if (error?.code === "23505") return "sem_mudanca";
    if (error) {
      logger.warn("[canal-pausado] abertura do aviso falhou", {
        detail: error.message,
        channel_session_id: channel.id,
      });
      return "falhou";
    }
    return "aberto";
  } catch (err) {
    logger.warn("[canal-pausado] sincronização interrompida", {
      channel_session_id: channel.id,
      organization_id: channel.organization_id,
      erro: err instanceof Error ? err.message : String(err),
    });
    return "falhou";
  }
}

function resolveBody(item: OpenPauseItem, reasonReadable: string): string {
  const previous = (item.body ?? "").trim();
  const rowLocal = `Resolved by the system: ${reasonReadable}.`;
  return previous === "" ? rowLocal : `${previous}\n\n${rowLocal}`;
}

async function close(
  db: SupabaseClient,
  item: OpenPauseItem,
  bodyLocal: string,
): Promise<boolean> {
  const { data, error } = await db
    .from("agent_inbox_items")
    .update({ status: "resolved", body: bodyLocal })
    .eq("id", item.id)
    .eq("status", "open")
    .select("id")
    .maybeSingle();
  if (error) {
    logger.warn("[canal-pausado] fechamento do aviso falhou", {
      detail: error.message,
      inbox_item_id: item.id,
    });
    return false;
  }
  return data !== null;
}

export const TITLE = PAUSE_NOTICE_TITLE;

export function closeArchivedChannelPauseNotice(
  db: SupabaseClient,
  channelLocal: ChannelTarget,
): Promise<PauseSyncOutcome> {
  return synchronizePauseNotice(db, channelLocal, { autor: "o sistema" });
}
