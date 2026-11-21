import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import { hashKey } from "@tanstack/react-query";
import type {
  ConversationsFilters,
  ConversationWithContact,
} from "@/hooks/inbox/useConversationsRealtime";
import { comandoDaConversa } from "@/lib/inbox/comando-da-conversa";
import { CONVERSATION_TERMINAL_STATUSES } from "@/lib/schemas/messaging";
import { marcadoresEscolhidos } from "@/lib/inbox/marcador-da-conversa";

/** A ATUALIZAÇÃO DO REALTIME ENTRA NA LISTA QUE JÁ ESTÁ NA TELA (#2366). */

/** Uma página da lista, como o `useInfiniteQuery` a guarda. */
interface PaginaDaLista {
  data: ConversationWithContact[];
  meta?: { cursor?: string | null; has_more?: boolean };
}

type ListaEmCache = InfiniteData<PaginaDaLista>;

/** Campos que a ROTA resolve e o evento de `conversations` não carrega. */
const RESOLVIDOS_NA_ROTA = new Set(["contacts", "channel_sessions", "assigned_to_user_name"]);

/**
 * OS CAMPOS QUE DÃO A POSIÇÃO DE CADA LINHA — e que, por isso, a mescla NÃO
 * pode assumir que "fica onde estava".
 */
const CAMPOS_DA_ORDEM = [
  "last_message_at",
  "awaiting_since",
  "last_inbound_at",
  "last_outbound_at",
] as const;

/** A atualização muda onde a linha deveria estar? */
export function mudouAOrdem(
  anterior: ConversationWithContact,
  atualizacao: Record<string, unknown>,
): boolean {
  return CAMPOS_DA_ORDEM.some((campo) => {
    const valor = atualizacao[campo];
    if (valor === undefined) return false;
    return valor !== (anterior as unknown as Record<string, unknown>)[campo];
  });
}

/**
 * A linha de `conversations` que um evento do Realtime entrega — só para
 * `UPDATE`, e só com `id`.
 */
export function conversaAtualizada(payload: unknown): Record<string, unknown> | null {
  if (!payload || typeof payload !== "object") return null;
  const evento = payload as { eventType?: unknown; table?: unknown; new?: unknown };
  if (evento.eventType !== "UPDATE") return null;
  if (typeof evento.table === "string" && evento.table !== "conversations") return null;
  const linha = evento.new;
  if (!linha || typeof linha !== "object") return null;
  const id = (linha as { id?: unknown }).id;
  if (typeof id !== "string" || id.length === 0) return null;
  return linha as Record<string, unknown>;
}

/**
 * A linha em cache com os valores do evento por cima — mantendo o que o evento
 * não sabe (`RESOLVIDOS_NA_ROTA`).
 */
export function mesclarConversa(
  anterior: ConversationWithContact,
  atualizacao: Record<string, unknown>,
): ConversationWithContact {
  const mesclada: Record<string, unknown> = { ...anterior };
  for (const [campo, valor] of Object.entries(atualizacao)) {
    if (valor === undefined || RESOLVIDOS_NA_ROTA.has(campo)) continue;
    mesclada[campo] = valor;
  }
  // O nome de quem atende é resolvido no servidor a partir do `assigned_to_user_id`.
  // Dono novo com nome velho é pior que nome nenhum:
  if (
    "assigned_to_user_id" in atualizacao &&
    atualizacao.assigned_to_user_id !== anterior.assigned_to_user_id
  ) {
    delete mesclada.assigned_to_user_name;
  }
  return mesclada as unknown as ConversationWithContact;
}

/** O que a atualização faz com a conversa, do ponto de vista do filtro da aba. */
export type Julgamento = "fica" | "sai" | "indecidivel";

/** A conversa ainda pertence a esta lista depois da atualização? */
export function julgarAtualizacao(
  anterior: ConversationWithContact,
  atualizacao: Record<string, unknown>,
  filtros: ConversationsFilters,
): Julgamento {
  // Busca livre e etiqueta: a busca olha o conteúdo e o marcador olha TAMBÉM o
  // contato (`contacts.tags_do_contato`, ver `_handler.ts`).
  if (filtros.search?.trim()) return "indecidivel";
  const marcadores = marcadoresEscolhidos(
    typeof filtros.tag === "string" ? [filtros.tag] : (filtros.tag ?? []),
  );
  if (marcadores.length > 0) return "indecidivel";

  const atual = mesclarConversa(anterior, atualizacao);

  if (filtros.status) {
    // `readonly string[]` e não o tipo do filtro: a linha do evento chega como
    // `string`, e o que se compara aqui é o VALOR, não o vocabulário.
    const aceitos: readonly string[] =
      typeof filtros.status === "string" ? [filtros.status] : filtros.status;
    if (!aceitos.includes(atual.status)) return "sai";
  }
  // A régua do `exclude_finished` é a da rota (`CONVERSATION_TERMINAL_STATUSES`),
  // não `STATUS_ENCERRADOS`:
  const terminais: readonly string[] = CONVERSATION_TERMINAL_STATUSES;
  if (filtros.exclude_finished && terminais.includes(atual.status)) return "sai";

  if (filtros.assigned_to === "me") {
    // A lista já era a minha. Dono trocado não decide daqui: "Minhas" também traz
    // a conversa de que eu PARTICIPO (#2848), e quem sabe disso é a rota.
    if (atual.assigned_to_user_id !== anterior.assigned_to_user_id) return "indecidivel";
  } else if (filtros.assigned_to === "unassigned") {
    if (atual.assigned_to_user_id !== null) return "sai";
  } else if (filtros.assigned_to) {
    if (atual.assigned_to_user_id !== filtros.assigned_to) return "sai";
  }

  if (filtros.unread && (atual.unread_count_for_assignee ?? 0) <= 0) return "sai";
  if (filtros.channel_session_id && atual.channel_session_id !== filtros.channel_session_id) {
    return "sai";
  }
  if (filtros.is_group !== undefined && Boolean(atual.is_group) !== filtros.is_group) return "sai";

  if (filtros.comando && filtros.comando.length > 0) {
    // `comandoDaConversa` é a régua única de "quem manda" (a linha da lista usa a
    // MESMA).
    const { comando } = comandoDaConversa({
      status: String(atual.status),
      assigned_to_user_id: atual.assigned_to_user_id ?? null,
      assigned_to_user_name: atual.assigned_to_user_name ?? null,
      assignee_kind: atual.assignee_kind ?? null,
      bot_silenced_until: atual.bot_silenced_until ?? null,
      last_handoff_reason: atual.last_handoff_reason ?? null,
      force_human: atual.contacts?.force_human ?? null,
      is_blocked: atual.contacts?.is_blocked ?? null,
      is_group: atual.is_group ?? false,
    });
    // Desde a #4012 `ninguem` é palavra do banco: o vocabulário é o mesmo.
    if (!filtros.comando.includes(comando.quem)) return "sai";
  }

  return "fica";
}

/** A lista com a linha trocada no LUGAR dela — e removida quando ela sai do filtro. */
function mesclarPaginas(
  listas: ListaEmCache | undefined,
  atualizacao: Record<string, unknown>,
  filtros: ConversationsFilters,
): ListaEmCache | undefined {
  if (!listas) return listas;
  const id = atualizacao.id as string;
  return {
    ...listas,
    pages: listas.pages.map((pagina) => {
      const indice = pagina.data.findIndex((c) => c.id === id);
      if (indice < 0) return pagina;
      const anterior = pagina.data[indice];
      if (!anterior) return pagina;
      if (julgarAtualizacao(anterior, atualizacao, filtros) === "sai") {
        return { ...pagina, data: pagina.data.filter((c) => c.id !== id) };
      }
      const data = pagina.data.slice();
      data[indice] = mesclarConversa(anterior, atualizacao);
      return { ...pagina, data };
    }),
  };
}

/** Aplica o evento na lista que está na tela (e nas outras listas em cache). */
export function aplicarAtualizacaoNaLista(
  qc: QueryClient,
  chaveAtiva: readonly unknown[],
  filtrosAtivos: ConversationsFilters,
  payload: unknown,
): boolean {
  const atualizacao = conversaAtualizada(payload);
  if (!atualizacao) return false;
  const id = atualizacao.id as string;

  const ativa = qc.getQueryData<ListaEmCache>(chaveAtiva);
  const naAtiva = ativa?.pages.flatMap((p) => p.data).find((c) => c.id === id);
  if (!naAtiva) return false;
  // A posição da linha mudou: reordenar é do servidor (ver `CAMPOS_DA_ORDEM`).
  if (mudouAOrdem(naAtiva, atualizacao)) return false;
  if (julgarAtualizacao(naAtiva, atualizacao, filtrosAtivos) === "indecidivel") return false;

  qc.setQueryData<ListaEmCache>(chaveAtiva, (listas) =>
    mesclarPaginas(listas, atualizacao, filtrosAtivos),
  );

  // As outras abas em cache (a anterior, a que a pessoa vai reabrir). Cada uma é
  // julgada pelo filtro DELA:
  for (const [chave, listas] of qc.getQueriesData<ListaEmCache>({ queryKey: ["conversations"] })) {
    if (hashKey(chave) === hashKey(chaveAtiva)) continue;
    const daquela = listas?.pages.flatMap((p) => p.data).find((c) => c.id === id);
    if (!daquela) continue;
    const filtrosDaquela = chave[1] as ConversationsFilters;
    if (julgarAtualizacao(daquela, atualizacao, filtrosDaquela) === "indecidivel") continue;
    qc.setQueryData<ListaEmCache>(chave, (atuais) =>
      mesclarPaginas(atuais, atualizacao, filtrosDaquela),
    );
  }

  /** A CONVERSA ABERTA, quando já está em cache. */
  qc.setQueryData<ConversationWithContact>(["conversation", id], (aberta) =>
    aberta ? mesclarConversa(aberta, atualizacao) : aberta,
  );

  return true;
}
