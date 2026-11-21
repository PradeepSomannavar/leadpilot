"use client";
import { hashKey, useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { useRealtimeChannel } from "@/hooks/realtime/useRealtimeChannel";
import { useRefetchDeSeguranca } from "@/hooks/realtime/useRefetchDeSeguranca";
import { agendarRecargaDasConversas } from "@/hooks/inbox/recargaDasConversas";
import { aplicarAtualizacaoNaLista } from "@/lib/inbox/atualizacao-da-lista";
import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import {
  type ModoDeEtiqueta,
  marcadoresEscolhidos,
} from "@/lib/inbox/marcador-da-conversa";
import type { Conversation } from "@/lib/types/messaging";
import { ehAFila, type ComandoDoBanco } from "@/lib/inbox/comando-da-conversa";

export interface ContactSummary {
  id: string;
  display_name: string | null;
  name: string | null;
  /** Nome salvo na agenda do celular. SÓ A EQUIPE vê (`rotuloParaAEquipe`); nunca vai em mensagem.
   *  Opcional: conversas em cache de antes do campo existir. */
  address_book_name?: string | null;
  phone_number: string | null;
  tags: string[];
  is_blocked: boolean;
  is_anonymized: boolean;
  /** Spec 21: lido da coluna, nunca de etiqueta (o selo "Pessoal" da fatia 3 lê daqui). */
  is_personal: boolean;
  /**
   * Issue 3005: o papel do contato — `cliente` (default do banco) ou
   * `fornecedor`. Lido da COLUNA, nunca de etiqueta:
   */
  contact_type?: string | null;
  /**
   * Caminho da foto no bucket privado. A tela nunca usa este valor como src —
   * só para saber SE existe foto;
   */
  avatar_storage_path?: string | null;
  /**
   * A trava irrevogável pelo agente: ligada, NENHUM envio automático sai (o
   * guard de before-send lê esta coluna).
   */
  force_human?: boolean | null;
}

/** O número POR ONDE a conversa entrou. */
export interface ChannelSummary {
  phone_number: string | null;
  display_name: string | null;
  /**
   * Quem impõe a regra deste número. A tela NÃO interpreta este valor — ela o
   * entrega a `estadoDaJanela` (lib/channels), que decide se há relógio a …
   */
  provider: string | null;
  social_platform?: string | null;
}

export type ConversationWithContact = Conversation & {
  contacts?: ContactSummary | null;
  channel_sessions?: ChannelSummary | null;
  /** O nome de quem atende, resolvido no servidor. */
  assigned_to_user_name?: string | null;
};

/** O vocabulário de LEITURA (7), que inclui os dois estados que só o motor escreve. */
export type StatusDeConversa =
  | "open"
  | "pending"
  | "resolved"
  | "claimed"
  | "ai_handling"
  | "closed"
  | "archived";

export interface ConversationsFilters {
  /** Um status ou vários — a aba Fila precisa de dois (open + pending). */
  status?: StatusDeConversa | readonly StatusDeConversa[];
  /** Esconde fechadas/arquivadas — ver `exclude_finished` no schema da rota. */
  exclude_finished?: boolean;
  assigned_to?: "me" | "unassigned" | string;
  /**
   * QUEM MANDA na conversa — o filtro que as abas Fila e Automático passaram a
   * usar (migration 0203). Pergunta diferente de `status`:
   */
  comando?: readonly ComandoDoBanco[];
  search?: string;
  /**
   * Só as que têm mensagem não lida para o dono. Vai ao BANCO — migration nenhuma,
   * a coluna `unread_count_for_assignee` já existe.
   */
  unread?: boolean;
  channel_session_id?: string;
  /**
   * A FILA (#3876): só as conversas classificadas neste setor. O `set` da
   * serialização é a metade que o typecheck não pega — campo no tipo sem a linha …
   */
  sector_id?: string;
  /** A etiqueta, ou VÁRIAS (#1274). */
  tag?: string | readonly string[];
  /** E ou OU entre as etiquetas escolhidas (#1274). `e` é o padrão. */
  tagMode?: ModoDeEtiqueta;
  /** A aba "Grupos" do inbox (Task 10). Ausente = sem filtro, mostra tudo. */
  is_group?: boolean;
}

interface ListResponse {
  data: ConversationWithContact[];
  meta?: { cursor?: string | null; has_more?: boolean };
}

/**
 * A TROCA DE CHAVE QUE É A MESMA LISTA (#2366): os dois lados são a Fila e só o
 * `comando` mudou — é o `automatico-ativo` respondendo (`comandosDaFila`), não …
 */
export function soMudouOAutomaticoDaFila(
  anterior: ConversationsFilters,
  atual: ConversationsFilters,
): boolean {
  const { comando: _comandoAnterior, ...restoAnterior } = anterior;
  const { comando: _comandoAtual, ...restoAtual } = atual;
  return ehAFila(anterior) && ehAFila(atual) && hashKey([restoAnterior]) === hashKey([restoAtual]);
}

export function useConversationsRealtime(
  filters: ConversationsFilters,
  orgId: string | null,
  /** A CHAVE AINDA NÃO É A DEFINITIVA (#2365) — `false` segura a consulta. */
  habilitada = true,
) {
  const qc = useQueryClient();
  const queryKey = useMemo(() => ["conversations", filters] as const, [filters]);

  const query = useInfiniteQuery({
    queryKey,
    enabled: habilitada,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
      const qs = new URLSearchParams();
      // Lista vira `open,pending`; valor único continua saindo como antes.
      if (filters.status) {
        const lista: readonly StatusDeConversa[] =
          typeof filters.status === "string" ? [filters.status] : filters.status;
        qs.set("status", lista.join(","));
      }
      // O `qs.set` é metade do trabalho, e é a metade que o typecheck NÃO pega:
      if (filters.comando && filters.comando.length > 0) {
        qs.set("comando", filters.comando.join(","));
      }
      if (filters.exclude_finished) qs.set("exclude_finished", "true");
      if (filters.assigned_to) qs.set("assigned_to", filters.assigned_to);
      if (filters.search) qs.set("search", filters.search);
      if (filters.unread) qs.set("unread", "true");
      if (filters.channel_session_id) qs.set("channel_session_id", filters.channel_session_id);
      // A FILA (#3876) — ver o comentário do campo em `ConversationsFilters`.
      if (filters.sector_id) qs.set("sector_id", filters.sector_id);
      // `append`, e não `set` (#1274): o filtro aceita várias etiquetas e cada
      // uma viaja como um `tag` repetido — que é o que a rota lê com `getAll`.
      for (const marcador of marcadoresEscolhidos(
        typeof filters.tag === "string" ? [filters.tag] : (filters.tag ?? []),
      ))
        qs.append("tag", marcador);
      // O `modo` só sai quando é `ou`: `e` é o padrão e não precisa viajar, e um
      // `&modo=e` colado num link de hoje mudaria a URL sem mudar o sentido.
      if (filters.tagMode === "ou") qs.set("modo", "ou");
      if (filters.is_group !== undefined) qs.set("is_group", filters.is_group ? "true" : "false");
      if (pageParam) qs.set("cursor", pageParam);
      qs.set("limit", "50");
      try {
        return await apiClient.get<ListResponse>(`/api/v1/conversations?${qs.toString()}`);
      } catch (err) {
        showApiError(err);
        throw err;
      }
    },
    getNextPageParam: (last) =>
      last.meta?.has_more && last.meta.cursor ? last.meta.cursor : undefined,
    // Mesma razão do hilo de mensagens: o inbox é a tela em que a informação
    // chega de fora enquanto ninguém olha, e voltar para a aba é quando a …
    refetchOnWindowFocus: true,
    // #2366 — A LISTA NÃO VOLTA AO SKELETON NUM REFETCH.
    placeholderData: (anterior, queryAnterior) =>
      queryAnterior && soMudouOAutomaticoDaFila(queryAnterior.queryKey[1], filters)
        ? anterior
        : undefined,
  });

  /** O EVENTO DE UMA CONVERSA NÃO DECLARA A LISTA INTEIRA VELHA (#2366). */
  const onChange = useCallback(
    (payload: unknown) => {
      if (aplicarAtualizacaoNaLista(qc, queryKey, filters, payload)) return;
      agendarRecargaDasConversas(qc);
    },
    [qc, queryKey, filters],
  );

  // G4-01 (visibility_mode): a subscription postgres_changes HERDA a RLS de
  // SELECT de `conversations` — o Supabase Realtime avalia as policies do usuário …
  const { status: realtimeStatus, ultimaEntrega } = useRealtimeChannel({
    name: orgId ? `inbox-${orgId}` : "inbox-disabled",
    postgresChanges: orgId
      ? {
          event: "*",
          schema: "public",
          table: "conversations",
          filter: `organization_id=eq.${orgId}`,
        }
      : undefined,
    onChange,
    enabled: !!orgId,
  });

  /** A REDE DE SEGURANÇA — o inbox era a única tela viva que não tinha. */
  const seguranca = useRefetchDeSeguranca<{ pages: ListResponse[] }>({
    queryKey,
    assinatura: (d) => {
      const conversas = d?.pages.flatMap((p) => p.data) ?? [];
      let maior = "";
      for (const c of conversas) {
        const t = c.last_message_at ?? "";
        if (t > maior) maior = t;
      }
      return `${conversas.length}:${maior}`;
    },
    ultimaEntrega,
    enabled: !!orgId,
  });

  return { ...query, realtimeStatus, seguranca };
}
