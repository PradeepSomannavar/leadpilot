import { channelDisabled } from "@/lib/channels/desativado";
import { channelName } from "@/lib/channels/state";
import { tagDeIdioma } from "@/lib/i18n/dates";
import type { Idioma } from "@/lib/i18n/idiomas";
import { DEFAULT_TIME_ZONE } from "@/lib/time/time-zones";

export const PAUSED_CHANNEL_KIND = "canal_pausado" as const;

export interface EvaluatedChannel {
  id: string;
  organization_id: string;
  display_name?: string | null;
  phone_number?: string | null;
  archived_at: string | null;
  metadata: Record<string, unknown> | null;
}

export interface OpenPauseItem {
  id: string;
  body: string | null;
}

export type PauseResolutionReason = "reativado" | "canal_arquivado";

export type PauseNoticeDecision =
  | { acao: "abrir"; titulo: string; corpo: string }
  | { acao: "atualizar"; item: OpenPauseItem; titulo: string; corpo: string }
  | { acao: "resolver"; item: OpenPauseItem; motivo: PauseResolutionReason; corpo: string }
  | { acao: "nada" };

export interface PauseContext {
  autor: string;
  agora: Date;
  idioma?: Idioma;
}

const REASON_READABLE: Record<PauseResolutionReason, string> = {
  reativado: "the channel was reactivated",
  canal_arquivado: "the channel was archived",
};

export const PAUSE_NOTICE_TITLE =
  "This channel is paused — it doesn't receive or send messages";

export function pauseTime(now: Date, language?: Idioma): string {
  return new Intl.DateTimeFormat(tagDeIdioma(language ?? "en"), {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: DEFAULT_TIME_ZONE,
  }).format(now);
}

export function pauseNoticeBody(
  channel: EvaluatedChannel,
  context: PauseContext,
): string {
  const label = channelName(channel);
  return (
    `«${label}» has been paused since ${pauseTime(context.agora, context.idioma)} — it was paused by ${context.autor}.

While the pause lasts, messages don't come in or go out through this channel. To get back, resume it in Connections.`
  );
}

export function evaluatePauseNotice(
  channelLocal: EvaluatedChannel,
  item: OpenPauseItem | null,
  contextLocal: PauseContext,
): PauseNoticeDecision {
  if (channelLocal.archived_at !== null) {
    return item ? resolve(item, "canal_arquivado") : { acao: "nada" };
  }
  if (!channelDisabled(channelLocal.metadata)) {
    return item ? resolve(item, "reativado") : { acao: "nada" };
  }
  const title = PAUSE_NOTICE_TITLE;
  const bodyLocal = pauseNoticeBody(channelLocal, contextLocal);
  if (item) return { acao: "atualizar", item, titulo: title, corpo: bodyLocal };
  return { acao: "abrir", titulo: title, corpo: bodyLocal };
}

function resolve(
  item: OpenPauseItem,
  reason: PauseResolutionReason,
): PauseNoticeDecision {
  const previous = (item.body ?? "").trim();
  const row = `Resolved by the system: ${REASON_READABLE[reason]}.`;
  return {
    acao: "resolver",
    item,
    motivo: reason,
    corpo: previous === "" ? row : `${previous}\n\n${row}`,
  };
}
