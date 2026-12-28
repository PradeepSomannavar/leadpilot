"use client";

import { useDateLocale } from "@/hooks/i18n/useLocaleDeData";

import type { Locale } from "date-fns";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useT } from "@/hooks/i18n/useT";
import { format, isToday, isYesterday } from "date-fns";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { MessageBubble } from "./MessageBubble";
import { splitReactions } from "@/lib/inbox/reactions-in-thread";
import { termWithoutAccents } from "@/lib/inbox/search-term";
import { NoteCard } from "./NoteCard";
import { ConversationHandoffCard } from "./HandoffCard";
import { useThreadAutoScroll } from "@/hooks/inbox/useThreadAutoScroll";
import { useMessagesRealtime } from "@/hooks/inbox/useMessagesRealtime";
import { useConversationNotes } from "@/hooks/inbox/useConversationNotes";
import { useConversationHandoffs } from "@/hooks/inbox/useConversationHandoffs";
import { useClaimConversation } from "@/hooks/inbox/useClaimConversation";
import { useDeleteNote } from "@/hooks/inbox/useDeleteNote";
import { useEditMessage } from "@/hooks/inbox/useChangeMessage";
import { useDebugToggle } from "@/hooks/ai/useDebugToggle";
import { useActiveOrg, useUser } from "@/hooks/auth/AuthProvider";
import { ROLE_RANK } from "@/lib/auth/types";
import { capabilitiesOf, carriesMessages, type ChannelProvider } from "@/lib/channels/capabilities";
import { buildHandoffCards, type HandoffCard } from "@/lib/escalation/handoff-card";
import type { Message, Note } from "@/lib/types/messaging";

interface Props {
  conversationId: string | null;
  searchTerm?: string;
  provider?: string | null;
  onResponder?: (m: Message) => void;
  onEncaminhar?: (m: Message) => void;
  dono?: { userId: string | null; nome: string | null } | null;
  contatoId?: string | null;
  contatoRecusaEnvio?: boolean;
  soNaCaixa?: boolean;
}

export type ThreadItem =
  | { kind: "message"; ts: string; data: Message }
  | { kind: "note"; ts: string; data: Note }
  | { kind: "passagem"; ts: string; data: HandoffCard };

export function mergeThreadItems(
  messages: Message[],
  notes: Note[],
  handoffs: HandoffCard[] = [],
): ThreadItem[] {
  const items: ThreadItem[] = [
    ...messages.map((data): ThreadItem => ({ kind: "message", ts: data.sent_at, data })),
    ...notes.map((data): ThreadItem => ({ kind: "note", ts: data.created_at, data })),
    ...handoffs.map((data): ThreadItem => ({ kind: "passagem", ts: data.criadoEm, data })),
  ];
  items.sort((a, b) => new Date(a.ts).getTime() - new Date(b.ts).getTime());
  return items;
}

function dayLabel(d: Date, t: (textLocal: string) => string = (textLocal2) => textLocal2, locale: Locale): string {
  if (isToday(d)) return t("Today");
  if (isYesterday(d)) return t("Yesterday");
  return format(d, "dd/MM/yyyy", { locale: locale });
}

const HIGHLIGHT_OF_QUOTED_MS = 2400;
const PAGES_UNTIL_A_QUOTED = 10;

export function ChatThread({
  conversationId,
  provider,
  onResponder: onReply,
  onEncaminhar: onForward,
  dono: owner,
  contatoId: contactId,
  contatoRecusaEnvio: contactRejectionSending = false,
  searchTerm = "",
  soNaCaixa: onlyInBox = false,
}: Props) {
  const localeOfData = useDateLocale();
  const t = useT();
  const q = useMessagesRealtime(conversationId);
  const notes = useConversationNotes(conversationId);
  const handoffsLocal = useConversationHandoffs(conversationId);
  const claim = useClaimConversation();
  const activeOrg = useActiveOrg();
  const currentUser = useUser();
  const deleteNote = useDeleteNote(conversationId ?? "");
  const { editar: edit, apagar: deleteLocal, ocultar: hide, restaurar: restore, reenviar: resend, reagir: react } = useEditMessage(conversationId);
  const canManage = activeOrg != null && ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager;
  const canSend = activeOrg != null && ROLE_RANK[activeOrg.role] >= ROLE_RANK.agent;
  const channelChangesSent = carriesMessages(provider)
    && capabilitiesOf(provider as ChannelProvider).alteraMensagemEnviada;
  const channelAllowsReaction = carriesMessages(provider)
    && capabilitiesOf(provider as ChannelProvider).podeReagir;
  const { enabled: debugCitations } = useDebugToggle(activeOrg?.role ?? null);

  const messages: Message[] = useMemo(
    () => q.data?.pages.flatMap((p) => p.data) ?? [],
    [q.data],
  );

  const term = termWithoutAccents(searchTerm.trim());
  const results = useMemo(
    () =>
      new Set(
        messages
          .filter(
            (m) =>
              term &&
              !m.revoked_at &&
              !m.metadata?.crm_hidden_at &&
              termWithoutAccents(m.body ?? "").includes(term),
          )
          .map((m) => m.id),
      ),
    [messages, term],
  );
  const byId = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);

  const cards: HandoffCard[] = useMemo(
    () =>
      buildHandoffCards(handoffsLocal, {
        usuarioId: currentUser.id,
        donoId: owner?.userId ?? null,
        donoNome: owner?.nome ?? null,
      }),
    [handoffsLocal, currentUser.id, owner?.userId, owner?.nome],
  );

  const { falas: utterances, reacoesPorAlvo: reactionsByTarget } = useMemo(() => splitReactions(messages), [messages]);

  const items: ThreadItem[] = useMemo(
    () => mergeThreadItems(utterances, notes, cards),
    [utterances, notes, cards],
  );

  const lastItem = items[items.length - 1];
  const lastMessage = [...items].reverse().find((item) => item.kind === "message");
  const latest = lastMessage?.kind === "message" ? lastMessage.data : null;
  const scroll = useThreadAutoScroll({
    conversationId,
    ready: !!conversationId && !q.isLoading && !q.isError && items.length > 0,
    itemCount: items.length,
    lastItemKey: lastItem ? `${lastItem.kind}:${lastItem.data.id}` : "",
    lastMessageId: latest?.id ?? "",
    lastMessageIsOwn: latest?.direction === "outbound"
      && (latest.sent_by_user_id === currentUser.id || latest.metadata?._optimistic === true),
    pages: q.data?.pages.length ?? 0,
    searching: !!term,
  }, onlyInBox);
  const { scrollerRef, contentRef, bottomRef } = scroll;

  const [quotedHighlighted, setQuotedHighlighted] = useState<string | null>(null);
  const highlightOfQuoted = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (highlightOfQuoted.current) clearTimeout(highlightOfQuoted.current);
    },
    [],
  );

  function elementOfMessage(id: string): HTMLElement | null {
    return scrollerRef.current?.querySelector<HTMLElement>(`[data-message-id="${id}"]`) ?? null;
  }

  async function goToQuoted(id: string) {
    let target = elementOfMessage(id);
    let pagesLocal = 0;
    let hasMore = q.hasNextPage;
    while (!target && hasMore && pagesLocal < PAGES_UNTIL_A_QUOTED) {
      scroll.beforeLoadOlder();
      const next = await q.fetchNextPage();
      pagesLocal += 1;
      hasMore = next?.hasNextPage ?? false;
      for (let wait = 0; wait < 20 && !target; wait += 1) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        target = elementOfMessage(id);
      }
    }
    if (!target) {
      toast.info(t("The original message is no longer in the conversation."));
      return;
    }
    target.scrollIntoView({ block: "center" });
    setQuotedHighlighted(id);
    if (highlightOfQuoted.current) clearTimeout(highlightOfQuoted.current);
    highlightOfQuoted.current = setTimeout(
      () => setQuotedHighlighted(null),
      HIGHLIGHT_OF_QUOTED_MS,
    );
  }

  useEffect(() => {
    if (term)
      scrollerRef.current
        ?.querySelector('[data-search-match="true"]')
        ?.scrollIntoView({ block: "nearest" });
  }, [term, scrollerRef]);

  const signalOfChannel = {
    "data-testid": "chat-thread",
    "data-realtime-status-mensagens": q.realtimeStatus,
    "data-refetch-divergencias-mensagens": q.seguranca?.divergencias ?? 0,
  } as const;

  if (!conversationId) {
    return (
      <div
        {...signalOfChannel}
        className="flex h-full items-center justify-center text-sm text-muted-foreground"
      >
        {t("Select a conversation")}
      </div>
    );
  }

  if (q.isLoading) {
    return (
      <div {...signalOfChannel} className="space-y-3 p-4">
        {[1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-12 w-2/3" />
        ))}
      </div>
    );
  }

  if (q.isError) {
    return (
      <div
        {...signalOfChannel}
        className="flex h-full flex-col items-center justify-center gap-2 text-sm text-muted-foreground"
      >
        <p>{t("Error loading messages.")}</p>
        <Button size="sm" variant="outline" onClick={() => q.refetch()}>
          {t("Try again")}
        </Button>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div
        {...signalOfChannel}
        className="flex h-full items-center justify-center text-sm text-muted-foreground"
      >
        {t("No messages in this conversation.")}
      </div>
    );
  }

  const groups: { key: string; date: Date; items: ThreadItem[] }[] = [];
  for (const item of items) {
    const rawDate = new Date(item.ts);
    const d = Number.isNaN(rawDate.getTime()) ? new Date() : rawDate;
    const key = format(d, "yyyy-MM-dd");
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.items.push(item);
    else groups.push({ key, date: d, items: [item] });
  }

  return (
    <div {...signalOfChannel} className="relative flex h-full min-h-0 min-w-0 flex-col">
      {term && (
        <div className="px-4 py-1 text-xs text-muted-foreground" role="status">
          {t("Results in loaded messages")}: {results.size}
        </div>
      )}
      <div ref={scrollerRef} role="region" aria-label={t("Conversation messages")} tabIndex={0}
        onScroll={scroll.onScroll} onWheel={scroll.onWheel} onTouchMove={scroll.onTouchMove}
        onPointerDown={scroll.onPointerDown} onKeyDown={scroll.onKeyDown}
        className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain py-2">
        <div ref={contentRef}>
        {q.hasNextPage && (
          <div className="flex justify-center py-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => { scroll.beforeLoadOlder(); q.fetchNextPage(); }}
              disabled={q.isFetchingNextPage}
            >
              {q.isFetchingNextPage ? t("Loading…") : t("Load older ones")}
            </Button>
          </div>
        )}

        {groups.map((g) => (
          <div key={g.key} className="space-y-1">
            <div className="sticky top-0 z-10 flex justify-center py-1">
              <span className="rounded-full bg-background/80 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground backdrop-blur">
                {dayLabel(g.date, t, localeOfData)}
              </span>
            </div>
            {g.items.map((item) =>
              item.kind === "passagem" ? (
                <ConversationHandoffCard
                  key={`passagem-${item.data.id}`}
                  cartao={item.data}
                  contatoId={contactId ?? null}
                  assumindo={claim.isPending}
                  onAssumir={() =>
                    conversationId &&
                    claim.mutate({
                      conversation_id: conversationId,
                      expected_assignee: owner?.userId ?? null,
                    })
                  }
                />
              ) : item.kind === "note" ? (
                <NoteCard
                  key={`note-${item.data.id}`}
                  note={item.data}
                  onDelete={
                    item.data.created_by_user_id === currentUser.id || canManage
                      ? () => deleteNote.mutate(item.data.id)
                      : undefined
                  }
                />
              ) : (
                <MessageBubble
                  key={`msg-${item.data.id}`}
                  message={item.data}
                  searchMatch={results.has(item.data.id)}
                  debugCitations={debugCitations}
                  destacada={quotedHighlighted === item.data.id}
                  onIrParaCitada={goToQuoted}
                  onResponder={onReply}
                  onEncaminhar={onForward}
                  citada={byId.get(item.data.reply_to_message_id ?? "") ?? null}
                  reacoes={reactionsByTarget.get(item.data.id)}
                  onReagir={canSend && channelAllowsReaction && !contactRejectionSending
                    && Boolean(item.data.external_id) && item.data.type !== "reaction"
                    && !item.data.metadata?._optimistic
                    ? (emoji) => react.mutateAsync({ id: item.data.id, emoji }).then(() => undefined)
                    : undefined}
                  viewerUserId={currentUser.id}
                  onEditar={channelChangesSent && item.data.sent_by_user_id === currentUser.id
                    ? (text) => edit.mutateAsync({ id: item.data.id, text }).then(() => undefined)
                    : undefined}
                  onApagar={channelChangesSent && item.data.sent_by_user_id === currentUser.id
                    ? () => deleteLocal.mutateAsync(item.data.id).then(() => undefined)
                    : undefined}
                  onOcultar={canManage && item.data.direction === "inbound"
                    ? () => hide.mutateAsync(item.data.id).then(() => undefined)
                    : undefined}
                  onRestaurar={canManage && item.data.direction === "inbound"
                    ? () => restore.mutateAsync(item.data.id).then(() => undefined)
                    : undefined}
                  onReenviar={canSend && item.data.direction === "outbound"
                    ? (confirmed) => resend.mutateAsync({ id: item.data.id, confirmado: confirmed }).then(() => undefined)
                    : undefined}
                  podeReenviarDeOutros={canManage}
                />
              ),
            )}
          </div>
        ))}

        <div ref={bottomRef} />
        </div>
      </div>
      {scroll.hasNewMessages && (
        <div className="absolute inset-x-0 bottom-3 z-20 flex justify-center px-3" role="status" aria-live="polite">
          <Button size="sm" className="h-auto max-w-full whitespace-normal rounded-full shadow-lg"
            onClick={() => scroll.scrollToEnd()}>
            {t("New messages · Go to the end")}
          </Button>
        </div>
      )}
    </div>
  );
}
