"use client";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";

export interface EnderecoDaResposta {
  phone_number: string | null;
  via: "ultima_recebida" | "principal";
  has_extras: boolean;
  follows_last_inbound: boolean;
}

export function useEnderecoDaResposta(conversationId: string, lastEntry: string | null) {
  return useQuery({
    queryKey: ["conversation-reply-address", conversationId, lastEntry],
    enabled: !!conversationId,
    queryFn: async () => {
      try {
        return await apiClient.get<{ data: EnderecoDaResposta }>(
          `/api/v1/conversations/${conversationId}/reply-address`,
        );
      } catch (err) {
        showApiError(err);
        throw err;
      }
    },
  });
}
