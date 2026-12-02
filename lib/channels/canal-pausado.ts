import { canalDesativado } from "@/lib/channels/desativado";
import { nomeDoCanal } from "@/lib/channels/estado";
import { tagDeIdioma } from "@/lib/i18n/datas";
import type { Idioma } from "@/lib/i18n/idiomas";
import { FUSO_PADRAO } from "@/lib/tempo/fusos";

export const KIND_CANAL_PAUSADO = "canal_pausado" as const;

export interface CanalAvaliado {
  id: string;
  organization_id: string;
  display_name?: string | null;
  phone_number?: string | null;
  archived_at: string | null;
  metadata: Record<string, unknown> | null;
}

export interface ItemDePausaAberto {
  id: string;
  body: string | null;
}

export type MotivoDaResolucaoDePausa = "reativado" | "canal_arquivado";

export type DecisaoDeAvisoDePausa =
  | { acao: "abrir"; titulo: string; corpo: string }
  | { acao: "atualizar"; item: ItemDePausaAberto; titulo: string; corpo: string }
  | { acao: "resolver"; item: ItemDePausaAberto; motivo: MotivoDaResolucaoDePausa; corpo: string }
  | { acao: "nada" };

export interface ContextoDaPausa {
  autor: string;
  agora: Date;
  idioma?: Idioma;
}

const REASON_READABLE: Record<MotivoDaResolucaoDePausa, string> = {
  reativado: "the channel was reactivated",
  canal_arquivado: "the channel was archived",
};

export const TITULO_DO_AVISO_DE_PAUSA =
  "This channel is paused — it doesn't receive or send messages";

export function momentoDaPausa(now: Date, language?: Idioma): string {
  return new Intl.DateTimeFormat(tagDeIdioma(language ?? "en"), {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: FUSO_PADRAO,
  }).format(now);
}

export function corpoDoAvisoDePausa(
  channel: CanalAvaliado,
  context: ContextoDaPausa,
): string {
  const label = nomeDoCanal(channel);
  return (
    `«${label}» has been paused since ${momentoDaPausa(context.agora, context.idioma)} — it was paused by ${context.autor}.

While the pause lasts, messages don't come in or go out through this channel. To get back, resume it in Connections.`
  );
}

export function avaliarAvisoDePausa(
  channelLocal: CanalAvaliado,
  item: ItemDePausaAberto | null,
  contextLocal: ContextoDaPausa,
): DecisaoDeAvisoDePausa {
  if (channelLocal.archived_at !== null) {
    return item ? resolve(item, "canal_arquivado") : { acao: "nada" };
  }
  if (!canalDesativado(channelLocal.metadata)) {
    return item ? resolve(item, "reativado") : { acao: "nada" };
  }
  const title = TITULO_DO_AVISO_DE_PAUSA;
  const bodyLocal = corpoDoAvisoDePausa(channelLocal, contextLocal);
  if (item) return { acao: "atualizar", item, titulo: title, corpo: bodyLocal };
  return { acao: "abrir", titulo: title, corpo: bodyLocal };
}

function resolve(
  item: ItemDePausaAberto,
  reason: MotivoDaResolucaoDePausa,
): DecisaoDeAvisoDePausa {
  const previous = (item.body ?? "").trim();
  const row = `Resolved by the system: ${REASON_READABLE[reason]}.`;
  return {
    acao: "resolver",
    item,
    motivo: reason,
    corpo: previous === "" ? row : `${previous}\n\n${row}`,
  };
}
