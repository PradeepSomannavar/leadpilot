"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { usePermission } from "@/hooks/auth/AuthProvider";
import { useRealtimeChannel } from "@/hooks/realtime/useRealtimeChannel";
import { apiClient } from "@/lib/api/client";
import type { PassagemDaConversa } from "@/lib/escalacao/cartao-da-passagem";

/** AS PASSAGENS DAQUELA CONVERSA — poucas por conversa, query simples. */
export function usePassagensDaConversa(conversationId: string | null): PassagemDaConversa[] {
  const podeConsultar = usePermission("inbox.passagens.view");
  const qc = useQueryClient();
  const queryKey = ["passagens", conversationId] as const;

  const query = useQuery({
    queryKey,
    enabled: !!conversationId && podeConsultar,
    queryFn: async () => {
      try {
        return await apiClient.get<{ data: PassagemDaConversa[] }>(
          `/api/v1/conversations/${conversationId}/passagens`,
        );
      } catch (err) {
        showApiError(err);
        throw err;
      }
    },
    select: (res) => res.data,
  });

  const onChange = useCallback(() => {
    if (conversationId) qc.invalidateQueries({ queryKey: ["passagens", conversationId] });
  }, [qc, conversationId]);

  useRealtimeChannel({
    name: conversationId ? `conversation-passagens-${conversationId}` : "conversation-passagens-disabled",
    postgresChanges: conversationId
      ? {
          event: "UPDATE",
          schema: "public",
          table: "conversations",
          filter: `id=eq.${conversationId}`,
        }
      : undefined,
    onChange,
    enabled: !!conversationId && podeConsultar,
  });

  return query.data ?? [];
}
