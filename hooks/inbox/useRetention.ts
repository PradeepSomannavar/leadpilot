"use client";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import type { RetentionContext } from "@/lib/inbox/retention-copy";

export interface RetentionTrace {
  id: string;
  created_at: string;
  vetoed_gate: string | null;
  vetoed_code: string | null;
}

export interface RetentionData {
  retentions: RetentionTrace[];
  context: RetentionContext;
}

export function useRetention(conversationId: string | null) {
  return useQuery({
    queryKey: ["conversation-retention", conversationId],
    enabled: !!conversationId,
    refetchInterval: 30_000,
    queryFn: () =>
      apiClient
        .get<{ data: RetentionData }>(`/api/v1/conversations/${conversationId}/retention`)
        .then((r) => r.data),
  });
}
