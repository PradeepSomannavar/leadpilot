"use client";
import { hashKey, useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { useRealtimeChannel } from "@/hooks/realtime/useRealtimeChannel";
import { useSafetyRefetch } from "@/hooks/realtime/useSecurityRefetch";
import { scheduleConversationReload } from "@/hooks/inbox/conversationReload";
import { applyListUpdate } from "@/lib/inbox/list-update";
import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import {
  type LabelMode,
  selectedMarkers,
} from "@/lib/inbox/marker-of-the-conversation";
import type { Conversation } from "@/lib/types/messaging";
import { isQueue, type DatabaseControl } from "@/lib/inbox/command-of-the-conversation";

export interface ContactSummary {
  id: string;
  display_name: string | null;
  name: string | null;
  address_book_name?: string | null;
  phone_number: string | null;
  tags: string[];
  is_blocked: boolean;
  is_anonymized: boolean;
  is_personal: boolean;
  contact_type?: string | null;
  avatar_storage_path?: string | null;
  force_human?: boolean | null;
}

export interface ChannelSummary {
  phone_number: string | null;
  display_name: string | null;
  provider: string | null;
  social_platform?: string | null;
}

export type ConversationWithContact = Conversation & {
  contacts?: ContactSummary | null;
  channel_sessions?: ChannelSummary | null;
  assigned_to_user_name?: string | null;
};

export type ConversationStatus =
  | "open"
  | "pending"
  | "resolved"
  | "claimed"
  | "ai_handling"
  | "closed"
  | "archived";

export interface ConversationsFilters {
  status?: ConversationStatus | readonly ConversationStatus[];
  exclude_finished?: boolean;
  assigned_to?: "me" | "unassigned" | string;
  comando?: readonly DatabaseControl[];
  search?: string;
  unread?: boolean;
  channel_session_id?: string;
  sector_id?: string;
  tag?: string | readonly string[];
  tagMode?: LabelMode;
  is_group?: boolean;
}

interface ListResponse {
  data: ConversationWithContact[];
  meta?: { cursor?: string | null; has_more?: boolean };
}

export function onlyQueueAutomationChanged(
  previous: ConversationsFilters,
  current: ConversationsFilters,
): boolean {
  const { comando: _previousCommand, ...previousRest } = previous;
  const { comando: _currentCommand, ...currentRest } = current;
  return isQueue(previous) && isQueue(current) && hashKey([previousRest]) === hashKey([currentRest]);
}

export function useConversationsRealtime(
  filters: ConversationsFilters,
  orgId: string | null,
  enabled = true,
) {
  const qc = useQueryClient();
  const queryKey = useMemo(() => ["conversations", filters] as const, [filters]);

  const query = useInfiniteQuery({
    queryKey,
    enabled: enabled,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
      const qs = new URLSearchParams();
      if (filters.status) {
        const list: readonly ConversationStatus[] =
          typeof filters.status === "string" ? [filters.status] : filters.status;
        qs.set("status", list.join(","));
      }
      if (filters.comando && filters.comando.length > 0) {
        qs.set("comando", filters.comando.join(","));
      }
      if (filters.exclude_finished) qs.set("exclude_finished", "true");
      if (filters.assigned_to) qs.set("assigned_to", filters.assigned_to);
      if (filters.search) qs.set("search", filters.search);
      if (filters.unread) qs.set("unread", "true");
      if (filters.channel_session_id) qs.set("channel_session_id", filters.channel_session_id);
      if (filters.sector_id) qs.set("sector_id", filters.sector_id);
      for (const marker of selectedMarkers(
        typeof filters.tag === "string" ? [filters.tag] : (filters.tag ?? []),
      ))
        qs.append("tag", marker);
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
    refetchOnWindowFocus: true,
    placeholderData: (previous, previousQuery) =>
      previousQuery && onlyQueueAutomationChanged(previousQuery.queryKey[1], filters)
        ? previous
        : undefined,
  });

  const onChange = useCallback(
    (payload: unknown) => {
      if (applyListUpdate(qc, queryKey, filters, payload)) return;
      scheduleConversationReload(qc);
    },
    [qc, queryKey, filters],
  );

  const { status: realtimeStatus, ultimaEntrega: lastDelivery } = useRealtimeChannel({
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

  const security = useSafetyRefetch<{ pages: ListResponse[] }>({
    queryKey,
    assinatura: (d) => {
      const conversations = d?.pages.flatMap((p) => p.data) ?? [];
      let largest = "";
      for (const c of conversations) {
        const t = c.last_message_at ?? "";
        if (t > largest) largest = t;
      }
      return `${conversations.length}:${largest}`;
    },
    ultimaEntrega: lastDelivery,
    enabled: !!orgId,
  });

  return { ...query, realtimeStatus, seguranca: security };
}
