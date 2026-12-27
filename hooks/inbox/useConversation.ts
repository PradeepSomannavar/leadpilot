"use client";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import type { ConversationWithContact } from "./useConversationsRealtime";

export function useConversation(id: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ["conversation", id],
    enabled: enabled && !!id,
    retry: false,
    queryFn: () =>
      apiClient
        .get<{ data: ConversationWithContact }>(`/api/v1/conversations/${id}`)
        .then((r) => r.data),
  });
}

export function isNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}
