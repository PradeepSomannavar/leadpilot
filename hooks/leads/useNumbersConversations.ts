"use client";
import { useQuery } from "@tanstack/react-query";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";
import type { DealNumbers } from "@/app/api/v1/leads/[id]/conversations-and-calls/route";

interface Response {
  data: DealNumbers;
}

export function conversationsByNumberKey(leadId: string | null) {
  return ["conversas-dos-numeros", leadId] as const;
}

export function useNumberConversations(leadId: string | null) {
  return useQuery({
    queryKey: conversationsByNumberKey(leadId),
    enabled: !!leadId,
    queryFn: async () => {
      try {
        return await apiClient.get<Response>(`/api/v1/leads/${leadId}/conversations-and-calls`);
      } catch (err) {
        showApiError(err);
        throw err;
      }
    },
  });
}
