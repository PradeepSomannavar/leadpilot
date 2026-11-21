/** O CANAL PAUSADO NÃO FICA PAUSADO EM SILÊNCIO (issue #2389). */
import { canalDesativado } from "@/lib/channels/desativado";
import { nomeDoCanal } from "@/lib/channels/estado";
import { tagDeIdioma } from "@/lib/i18n/datas";
import type { Idioma } from "@/lib/i18n/idiomas";
import { FUSO_PADRAO } from "@/lib/tempo/fusos";

/** O kind do aviso em `agent_inbox_items` (vocabulário fechado por CHECK, migration 0589). */
export const KIND_CANAL_PAUSADO = "canal_pausado" as const;

/** O canal, e só o que a regra lê. */
export interface CanalAvaliado {
  id: string;
  organization_id: string;
  display_name?: string | null;
  phone_number?: string | null;
  archived_at: string | null;
  metadata: Record<string, unknown> | null;
}

/** O item aberto deste canal, se houver — um canal pausado = um item. */
export interface ItemDePausaAberto {
  id: string;
  body: string | null;
}

/**
 * Por que o aviso deixou de valer. O motivo entra no corpo, para "o operador
 * resolveu" e "o sistema viu que acabou" não ficarem iguais.
 */
export type MotivoDaResolucaoDePausa = "reativado" | "canal_arquivado";

export type DecisaoDeAvisoDePausa =
  /** Pausou e não havia item: nasce um. */
  | { acao: "abrir"; titulo: string; corpo: string }
  /** Pausa repetida/renovada com o item aberto: atualiza o corpo, nunca um segundo. */
  | { acao: "atualizar"; item: ItemDePausaAberto; titulo: string; corpo: string }
  /** Retomou ou arquivou com o item aberto: fecha sozinho, com o motivo no corpo. */
  | { acao: "resolver"; item: ItemDePausaAberto; motivo: MotivoDaResolucaoDePausa; corpo: string }
  /** Nada a fazer: sem item e nada que resolva, ou o canal nem está pausado. */
  | { acao: "nada" };

/** O que a decisão recebe de quem operou o clique. */
export interface ContextoDaPausa {
  /** Nome (ou e-mail) de quem pausou — é a primeira pergunta de quem lê no outro turno. */
  autor: string;
  /** Relógio: fake no teste, real na rota. */
  agora: Date;
  /**
   * O idioma de quem está operando. O item é LINHA GRAVADA — a Central mostra
   * como veio —, então é na escrita que o horário ganha o idioma de quem vai …
   */
  idioma?: Idioma;
}

/** O motivo vira frase — sem isto, quem lê o corpo vê um identificador cru. */
const MOTIVO_LEGIVEL: Record<MotivoDaResolucaoDePausa, string> = {
  reativado: "the channel was reactivated",
  canal_arquivado: "the channel was archived",
};

/** O título do item. Diz a CONSEQUÊNCIA, não a configuração. */
export const TITULO_DO_AVISO_DE_PAUSA =
  "This channel is paused — it doesn't receive or send messages";

/**
 * O horário no fuso que a interface já usa (`FUSO_PADRAO`) e no idioma de quem
 * vai ler. Relógio entra como parâmetro em toda a regra:
 */
export function momentoDaPausa(agora: Date, idioma?: Idioma): string {
  return new Intl.DateTimeFormat(tagDeIdioma(idioma ?? "en"), {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: FUSO_PADRAO,
  }).format(agora);
}

/** O corpo do aviso aberto/atualizado: o canal, quem pausou e quando, e a saída. */
export function corpoDoAvisoDePausa(
  canal: CanalAvaliado,
  contexto: ContextoDaPausa,
): string {
  const rotulo = nomeDoCanal(canal);
  return (
    `«${rotulo}» has been paused since ${momentoDaPausa(contexto.agora, contexto.idioma)} — it was paused by ${contexto.autor}.

While the pause lasts, messages don't come in or go out through this channel. To get back, resume it in Connections.`
  );
}

/** A decisão, para UM canal, num instante. */
export function avaliarAvisoDePausa(
  canal: CanalAvaliado,
  item: ItemDePausaAberto | null,
  contexto: ContextoDaPausa,
): DecisaoDeAvisoDePausa {
  if (canal.archived_at !== null) {
    return item ? resolver(item, "canal_arquivado") : { acao: "nada" };
  }
  if (!canalDesativado(canal.metadata)) {
    return item ? resolver(item, "reativado") : { acao: "nada" };
  }
  const titulo = TITULO_DO_AVISO_DE_PAUSA;
  const corpo = corpoDoAvisoDePausa(canal, contexto);
  if (item) return { acao: "atualizar", item, titulo, corpo };
  return { acao: "abrir", titulo, corpo };
}

/** Fecha o item com o motivo visível no CORPO, preservando o que já estava lá. */
function resolver(
  item: ItemDePausaAberto,
  motivo: MotivoDaResolucaoDePausa,
): DecisaoDeAvisoDePausa {
  const anterior = (item.body ?? "").trim();
  const linha = `Resolved by the system: ${MOTIVO_LEGIVEL[motivo]}.`;
  return {
    acao: "resolver",
    item,
    motivo,
    corpo: anterior === "" ? linha : `${anterior}\n\n${linha}`,
  };
}
