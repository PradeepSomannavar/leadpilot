"use client";
import { ehAFila } from "@/lib/inbox/comando-da-conversa";
import { useEffect, useMemo, useCallback } from "react";
import { useT } from "@/hooks/i18n/useT";
import type { InfiniteData, UseInfiniteQueryResult } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Check } from "@/lib/ui/icons";
import { useChannelSessions } from "@/hooks/channels/useChannelSessions";
import { useConversasComMencao } from "@/hooks/inbox/useConversasComMencao";
import { desmarcarConversaMencionada } from "@/lib/notifications/mencao-na-lista";

import { useAutomaticoAtivo } from "@/hooks/ai/useAutomaticoAtivo";
import { useMarcarComoExemplo } from "@/hooks/inbox/useMarcarComoExemplo";

import { ConversationListItem } from "./ConversationListItem";
import { EmptyInbox } from "@/components/empty";
import { EmptyPorFiltro } from "./EmptyPorFiltro";
import { filtrosAuxiliaresAtivos } from "@/lib/inbox/filtros-ativos";
import { textoDaFalhaDaLista } from "@/lib/inbox/falha-da-lista";
import type {
  ConversationsFilters,
  ConversationWithContact,
} from "@/hooks/inbox/useConversationsRealtime";

interface ListResponse {
  data: ConversationWithContact[];
  meta?: { cursor?: string | null; has_more?: boolean };
}

interface Props {
  /** Query já montada no pai — evita duplicar subscription Realtime + refetch. */
  listQuery: UseInfiniteQueryResult<InfiniteData<ListResponse>, Error>;
  filters: ConversationsFilters;
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Desliga os filtros auxiliares. Sem ele, o vazio por filtro nao oferece o botao. */
  onLimparFiltros?: () => void;
  /** Notifies parent when the visible list changes (used by keyboard nav). */
  onVisibleChange?: (ids: string[]) => void;
  /**
   * Seleção múltipla (#2484, F1). Quando `onAlternarSelecao` vem, cada linha
   * ganha a caixa de marcação e a lista oferece o "selecionar todas" — sem …
   */
  selecionados?: Set<string>;
  onAlternarSelecao?: (id: string) => void;
  onSelecionarTodosVisiveis?: () => void;
  /**
   * Quem a rota `usable-for-rag` aceita (atendente para cima, ou admin de
   * plataforma fora do suporte).
   */
  podeMarcarExemplo?: boolean;
}

export function ConversationList({
  listQuery: q,
  filters,
  selectedId,
  onSelect,
  onVisibleChange,
  onLimparFiltros,
  selecionados,
  onAlternarSelecao,
  onSelecionarTodosVisiveis,
  podeMarcarExemplo = false,
}: Props) {
  const t = useT();
  /** As conversas com menção pendente (#2372). */
  const mencionadas = useConversasComMencao();
  const abrirConversa = useCallback(
    (id: string) => {
      desmarcarConversaMencionada(id);
      onSelect(id);
    },
    [onSelect],
  );
  // Só mostra POR ONDE a conversa entrou quando há mais de um número.
  const canais = useChannelSessions().data ?? [];
  const maisDeUmCanal = canais.length > 1;

  // Fila (G5-03): a lista já vem ordenada por tempo de espera (server), então a
  // posição é o índice na lista visível.
  const isQueue = ehAFila(filters);
  // Uma leitura por lista, compartilhada por todas as linhas (react-query dedupa
  // com o cabeçalho, que faz a mesma pergunta).
  const automaticoDaOrg = useAutomaticoAtivo();

  /**
   * O "exemplo para a IA" (#3006) mora AQUI, uma vez por lista — e não em cada
   * linha.
   */
  const { alternar: alternarExemplo } = useMarcarComoExemplo();

  // Sem filtro de cliente: TODO filtro é parâmetro do schema e roda no banco.
  const items = useMemo(
    () => (q.data?.pages.flatMap((p) => p.data) ?? []) as ConversationWithContact[],
    [q.data],
  );

  // Notify parent of currently-visible IDs (for j/k nav). Must use effect
  // (not render-time call) — invoking onVisibleChange during render triggers …

  /**
   * O badge de atendente só entra quando DISCRIMINA — mesma regra do badge de
   * canal, e pelo mesmo motivo escrito lá:
   */
  const mostrarAtendente = useMemo(() => {
    if (filters.assigned_to) return false;
    if (filters.comando && !filters.comando.includes("humano")) return false;
    const donos = new Set(
      items.map((i) => i.assigned_to_user_id).filter((id): id is string => Boolean(id)),
    );
    return donos.size > 1;
  }, [filters.assigned_to, filters.comando, items]);

  /**
   * O ícone de robô, mesma regra dos dois badges acima: só entra quando
   * DISCRIMINA.
   */
  const mostrarAutomatico =
    !(filters.comando?.length === 1 && filters.comando[0] === "automatico");

  useEffect(() => {
    if (onVisibleChange) onVisibleChange(items.map((i) => i.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  // O SKELETON É DA PRIMEIRA CARGA (#2366) — nunca do refetch.
  if (q.isPending && items.length === 0) {
    return (
      <div className="space-y-3 p-3">
        {[1, 2, 3, 4, 5].map((i) => (
          <Skeleton key={i} className="h-16 w-full" />
        ))}
      </div>
    );
  }

  // O erro só fala quando NÃO HÁ O QUE PRESERVAR (#2366).
  if (q.isError && q.data === undefined) {
    return (
      <div className="space-y-2 p-4 text-center text-sm text-muted-foreground" role="alert">
        <p className="text-foreground">{textoDaFalhaDaLista(q.error, t)}</p>
        {/* A frase que impede a leitura de "perdi os dados" — o banco continua
            com tudo, é a LEITURA que não voltou. */}
        <p>{t("The conversations are still saved. Nothing was lost.")}</p>
        <Button
          size="sm"
          variant="outline"
          className="mt-2"
          onClick={() => q.refetch()}
        >
          {t("Try again")}
        </Button>
      </div>
    );
  }

  // Vazio por AUSENCIA: a caixa esta mesmo vazia, e o texto pode prometer que
  // mensagens vao aparecer.
  const filtrosAtivos = filtrosAuxiliaresAtivos(filters);
  if (items.length === 0 && filtrosAtivos.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <EmptyInbox />
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex-1 overflow-y-auto">
        {/* Vazio por FILTRO: fica DENTRO do return, nunca como `return` precoce —
            e por isso o bloco do `hasNextPage` abaixo continua sendo alcancado. */}
        {items.length === 0 && filtrosAtivos.length > 0 && (
          <EmptyPorFiltro filtros={filtrosAtivos} onLimpar={onLimparFiltros} />
        )}
        {/* Grupos tem uma regra que o vazio sozinho não conta: conversa de grupo
            só nasce na primeira mensagem recebida depois de o grupo ser ligado em
            Conexões › Grupos (spec: "Só entram os grupos escolhidos. O padrão é
            desligado"). A frase diz a regra, não o diagnóstico: o filtro Grupos
            soma com Fila e Busca, e a lista pode vir vazia com grupos ligados.
            Sem esta linha o operador só ouve "Nenhuma conversa com esses
            filtros" e acha o botão quebrado (issue #2103). */}
        {items.length === 0 && filters.is_group && (
          <p className="px-6 pb-6 text-center text-xs text-text-subtle">
            {t("Only groups turned on in Connections › Groups enter the inbox, and each one appears here from the first message received after turning it on (earlier history doesn't come in).")}
          </p>
        )}
        {/* Cabeça da seleção em lote (#2484, F1): marca de uma vez tudo o que
            está na tela. Some com a lista vazia — oferecer "selecionar todas"
            quando não há nenhuma é botão de mentira. */}
        {onAlternarSelecao && items.length > 0 && (
          <div className="flex items-center gap-2 border-b border-border/70 px-3 py-1.5">
            <button
              type="button"
              role="checkbox"
              aria-checked={
                selecionados
                  ? items.every((c) => selecionados.has(c.id))
                  : false
              }
              aria-label={t("Select all visible conversations")}
              title={t("Select all")}
              data-testid="selecionar-todas-visiveis"
              onClick={onSelecionarTodosVisiveis}
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border border-muted-foreground bg-background transition-colors hover:bg-surface-elevated focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-accent"
            >
              {selecionados && items.every((c) => selecionados.has(c.id)) && (
                <Check size={12} weight="bold" aria-hidden />
              )}
            </button>
            <span className="text-xs text-text-muted">{t("Select all")}</span>
          </div>
        )}
        {items.map((c, i) => (
          <ConversationListItem
            key={c.id}
            conversation={c}
            isSelected={c.id === selectedId}
            onSelect={abrirConversa}
            mencionado={mencionadas.has(c.id)}
            queuePosition={isQueue ? i + 1 : undefined}
            mostrarCanal={maisDeUmCanal}
            mostrarAtendente={mostrarAtendente}
            mostrarAutomatico={mostrarAutomatico}
            automaticoDaOrg={automaticoDaOrg.data}
            selecionado={selecionados?.has(c.id)}
            onAlternarSelecao={onAlternarSelecao}
            onAlternarExemplo={podeMarcarExemplo ? alternarExemplo : undefined}
          />
        ))}
        {q.hasNextPage && (
          <div className="flex justify-center p-3">
            <Button
              size="sm"
              variant="outline"
              onClick={() => q.fetchNextPage()}
              disabled={q.isFetchingNextPage}
            >
              {q.isFetchingNextPage ? t("Loading…") : t("Load more")}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
