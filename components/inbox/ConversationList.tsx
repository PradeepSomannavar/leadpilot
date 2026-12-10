"use client";
import { isQueue as matchesQueue } from "@/lib/inbox/command-of-the-conversation";
import { useEffect, useMemo, useCallback } from "react";
import { useT } from "@/hooks/i18n/useT";
import type { InfiniteData, UseInfiniteQueryResult } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Check } from "@/lib/ui/icons";
import { useChannelSessions } from "@/hooks/channels/useChannelSessions";
import { useConversationsWithMentions } from "@/hooks/inbox/useConversationsWithMencao";
import { unmarkMentionedConversation } from "@/lib/notifications/mencao-na-lista";

import { useAutomationEnabled } from "@/hooks/ai/useAutomaticActive";
import { useMarkAsExample } from "@/hooks/inbox/useMarkAsExample";

import { ConversationListItem } from "./ConversationListItem";
import { EmptyInbox } from "@/components/empty";
import { EmptyByFilter } from "./EmptyByFilter";
import { activeAuxiliaryFilters } from "@/lib/inbox/active-filters";
import { listFailureText } from "@/lib/inbox/list-failure";
import type {
  ConversationsFilters,
  ConversationWithContact,
} from "@/hooks/inbox/useConversationsRealtime";

interface ListResponse {
  data: ConversationWithContact[];
  meta?: { cursor?: string | null; has_more?: boolean };
}

interface Props {
  listQuery: UseInfiniteQueryResult<InfiniteData<ListResponse>, Error>;
  filters: ConversationsFilters;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onLimparFiltros?: () => void;
  /** Notifies parent when the visible list changes (used by keyboard nav). */
  onVisibleChange?: (ids: string[]) => void;
  selecionados?: Set<string>;
  onAlternarSelecao?: (id: string) => void;
  onSelecionarTodosVisiveis?: () => void;
  podeMarcarExemplo?: boolean;
}

export function ConversationList({
  listQuery: q,
  filters,
  selectedId,
  onSelect,
  onVisibleChange,
  onLimparFiltros: onClearFilters,
  selecionados: selectedItems,
  onAlternarSelecao: onToggleSelection,
  onSelecionarTodosVisiveis: onSelectAllVisibleItems,
  podeMarcarExemplo: canMarkExample = false,
}: Props) {
  const t = useT();
  const mentioned = useConversationsWithMentions();
  const openConversation = useCallback(
    (id: string) => {
      unmarkMentionedConversation(id);
      onSelect(id);
    },
    [onSelect],
  );
  const channels = useChannelSessions().data ?? [];
  const moreOfOneChannel = channels.length > 1;

  const isQueue = matchesQueue(filters);
  const automaticOfOrg = useAutomationEnabled();

  const { alternar: toggleExample } = useMarkAsExample();

  const items = useMemo(
    () => (q.data?.pages.flatMap((p) => p.data) ?? []) as ConversationWithContact[],
    [q.data],
  );

  // Notify parent of currently-visible IDs (for j/k nav). Must use effect
  // (not render-time call) — invoking onVisibleChange during render triggers …

  const showAttendant = useMemo(() => {
    if (filters.assigned_to) return false;
    if (filters.comando && !filters.comando.includes("humano")) return false;
    const owners = new Set(
      items.map((i) => i.assigned_to_user_id).filter((id): id is string => Boolean(id)),
    );
    return owners.size > 1;
  }, [filters.assigned_to, filters.comando, items]);

  const showAutomatic =
    !(filters.comando?.length === 1 && filters.comando[0] === "automatico");

  useEffect(() => {
    if (onVisibleChange) onVisibleChange(items.map((i) => i.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  if (q.isPending && items.length === 0) {
    return (
      <div className="space-y-3 p-3">
        {[1, 2, 3, 4, 5].map((i) => (
          <Skeleton key={i} className="h-16 w-full" />
        ))}
      </div>
    );
  }

  if (q.isError && q.data === undefined) {
    return (
      <div className="space-y-2 p-4 text-center text-sm text-muted-foreground" role="alert">
        <p className="text-foreground">{listFailureText(q.error, t)}</p>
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

  const filtersActiveItems = activeAuxiliaryFilters(filters);
  if (items.length === 0 && filtersActiveItems.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <EmptyInbox />
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex-1 overflow-y-auto">
        {items.length === 0 && filtersActiveItems.length > 0 && (
          <EmptyByFilter filtros={filtersActiveItems} onLimpar={onClearFilters} />
        )}
        {items.length === 0 && filters.is_group && (
          <p className="px-6 pb-6 text-center text-xs text-text-subtle">
            {t("Only groups turned on in Connections › Groups enter the inbox, and each one appears here from the first message received after turning it on (earlier history doesn't come in).")}
          </p>
        )}
        {onToggleSelection && items.length > 0 && (
          <div className="flex items-center gap-2 border-b border-border/70 px-3 py-1.5">
            <button
              type="button"
              role="checkbox"
              aria-checked={
                selectedItems
                  ? items.every((c) => selectedItems.has(c.id))
                  : false
              }
              aria-label={t("Select all visible conversations")}
              title={t("Select all")}
              data-testid="selecionar-todas-visiveis"
              onClick={onSelectAllVisibleItems}
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border border-muted-foreground bg-background transition-colors hover:bg-surface-elevated focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-accent"
            >
              {selectedItems && items.every((c) => selectedItems.has(c.id)) && (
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
            onSelect={openConversation}
            mencionado={mentioned.has(c.id)}
            queuePosition={isQueue ? i + 1 : undefined}
            mostrarCanal={moreOfOneChannel}
            mostrarAtendente={showAttendant}
            mostrarAutomatico={showAutomatic}
            automaticoDaOrg={automaticOfOrg.data}
            selecionado={selectedItems?.has(c.id)}
            onAlternarSelecao={onToggleSelection}
            onAlternarExemplo={canMarkExample ? toggleExample : undefined}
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
