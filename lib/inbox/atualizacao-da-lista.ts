import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import { hashKey } from "@tanstack/react-query";
import type {
  ConversationsFilters,
  ConversationWithContact,
} from "@/hooks/inbox/useConversationsRealtime";
import { comandoDaConversa } from "@/lib/inbox/comando-da-conversa";
import { CONVERSATION_TERMINAL_STATUSES } from "@/lib/schemas/messaging";
import { marcadoresEscolhidos } from "@/lib/inbox/marcador-da-conversa";




interface ListPage {
  data: ConversationWithContact[];
  meta?: { cursor?: string | null; has_more?: boolean };
}

type CachedList = InfiniteData<ListPage>;


const RESOLVED_IN_ROUTE = new Set(["contacts", "channel_sessions", "assigned_to_user_name"]);


const FIELDS_OF_ORDER = [
  "last_message_at",
  "awaiting_since",
  "last_inbound_at",
  "last_outbound_at",
] as const;


export function mudouAOrdem(
  previous: ConversationWithContact,
  update: Record<string, unknown>,
): boolean {
  return FIELDS_OF_ORDER.some((field) => {
    const value = update[field];
    if (value === undefined) return false;
    return value !== (previous as unknown as Record<string, unknown>)[field];
  });
}


export function conversaAtualizada(payload: unknown): Record<string, unknown> | null {
  if (!payload || typeof payload !== "object") return null;
  const event = payload as { eventType?: unknown; table?: unknown; new?: unknown };
  if (event.eventType !== "UPDATE") return null;
  if (typeof event.table === "string" && event.table !== "conversations") return null;
  const row = event.new;
  if (!row || typeof row !== "object") return null;
  const id = (row as { id?: unknown }).id;
  if (typeof id !== "string" || id.length === 0) return null;
  return row as Record<string, unknown>;
}


export function mesclarConversa(
  previous: ConversationWithContact,
  update: Record<string, unknown>,
): ConversationWithContact {
  const merged: Record<string, unknown> = { ...previous };
  for (const [field, value] of Object.entries(update)) {
    if (value === undefined || RESOLVED_IN_ROUTE.has(field)) continue;
    merged[field] = value;
  }


  if (
    "assigned_to_user_id" in update &&
    update.assigned_to_user_id !== previous.assigned_to_user_id
  ) {
    delete merged.assigned_to_user_name;
  }
  return merged as unknown as ConversationWithContact;
}


export type Julgamento = "fica" | "sai" | "indecidivel";


export function julgarAtualizacao(
  previous: ConversationWithContact,
  update: Record<string, unknown>,
  filters: ConversationsFilters,
): Julgamento {


  if (filters.search?.trim()) return "indecidivel";
  const markers = marcadoresEscolhidos(
    typeof filters.tag === "string" ? [filters.tag] : (filters.tag ?? []),
  );
  if (markers.length > 0) return "indecidivel";

  const current = mesclarConversa(previous, update);

  if (filters.status) {


    const accepted: readonly string[] =
      typeof filters.status === "string" ? [filters.status] : filters.status;
    if (!accepted.includes(current.status)) return "sai";
  }


  const terminal: readonly string[] = CONVERSATION_TERMINAL_STATUSES;
  if (filters.exclude_finished && terminal.includes(current.status)) return "sai";

  if (filters.assigned_to === "me") {


    if (current.assigned_to_user_id !== previous.assigned_to_user_id) return "indecidivel";
  } else if (filters.assigned_to === "unassigned") {
    if (current.assigned_to_user_id !== null) return "sai";
  } else if (filters.assigned_to) {
    if (current.assigned_to_user_id !== filters.assigned_to) return "sai";
  }

  if (filters.unread && (current.unread_count_for_assignee ?? 0) <= 0) return "sai";
  if (filters.channel_session_id && current.channel_session_id !== filters.channel_session_id) {
    return "sai";
  }
  if (filters.is_group !== undefined && Boolean(current.is_group) !== filters.is_group) return "sai";

  if (filters.comando && filters.comando.length > 0) {


    const { comando: command } = comandoDaConversa({
      status: String(current.status),
      assigned_to_user_id: current.assigned_to_user_id ?? null,
      assigned_to_user_name: current.assigned_to_user_name ?? null,
      assignee_kind: current.assignee_kind ?? null,
      bot_silenced_until: current.bot_silenced_until ?? null,
      last_handoff_reason: current.last_handoff_reason ?? null,
      force_human: current.contacts?.force_human ?? null,
      is_blocked: current.contacts?.is_blocked ?? null,
      is_group: current.is_group ?? false,
    });

    if (!filters.comando.includes(command.quem)) return "sai";
  }

  return "fica";
}


function mergePages(
  lists: CachedList | undefined,
  update: Record<string, unknown>,
  filters: ConversationsFilters,
): CachedList | undefined {
  if (!lists) return lists;
  const id = update.id as string;
  return {
    ...lists,
    pages: lists.pages.map((page) => {
      const index = page.data.findIndex((c) => c.id === id);
      if (index < 0) return page;
      const previous = page.data[index];
      if (!previous) return page;
      if (julgarAtualizacao(previous, update, filters) === "sai") {
        return { ...page, data: page.data.filter((c) => c.id !== id) };
      }
      const data = page.data.slice();
      data[index] = mesclarConversa(previous, update);
      return { ...page, data };
    }),
  };
}


export function aplicarAtualizacaoNaLista(
  qc: QueryClient,
  keyActive: readonly unknown[],
  filtersActiveItems: ConversationsFilters,
  payload: unknown,
): boolean {
  const update = conversaAtualizada(payload);
  if (!update) return false;
  const id = update.id as string;

  const active = qc.getQueryData<CachedList>(keyActive);
  const inActive = active?.pages.flatMap((p) => p.data).find((c) => c.id === id);
  if (!inActive) return false;

  if (mudouAOrdem(inActive, update)) return false;
  if (julgarAtualizacao(inActive, update, filtersActiveItems) === "indecidivel") return false;

  qc.setQueryData<CachedList>(keyActive, (lists) =>
    mergePages(lists, update, filtersActiveItems),
  );



  for (const [key, lists] of qc.getQueriesData<CachedList>({ queryKey: ["conversations"] })) {
    if (hashKey(key) === hashKey(keyActive)) continue;
    const that = lists?.pages.flatMap((p) => p.data).find((c) => c.id === id);
    if (!that) continue;
    const filtersThat = key[1] as ConversationsFilters;
    if (julgarAtualizacao(that, update, filtersThat) === "indecidivel") continue;
    qc.setQueryData<CachedList>(key, (currentItems) =>
      mergePages(currentItems, update, filtersThat),
    );
  }


  qc.setQueryData<ConversationWithContact>(["conversation", id], (open) =>
    open ? mesclarConversa(open, update) : open,
  );

  return true;
}
