"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import { sugestaoParaMostrar } from "@/lib/agent-engine/agent/sugestao-de-resposta";

export interface RascunhoDeResposta {
  id: string;
  revision: string;
  status: string;
  original_body: string | null;
  edited_body: string | null;
  error_code: string | null;
  proposals: Array<{ tool: string; arguments: unknown }>;
}

export function chaveDosRascunhos(conversationId: string) {
  return ["reply-drafts", conversationId] as const;
}

export function useRascunhoAssistido(conversationId: string, active = true) {
  const qc = useQueryClient();
  const key = chaveDosRascunhos(conversationId);
  const query = useQuery({
    queryKey: key,
    queryFn: () =>
      apiClient.get<{ data: { drafts: RascunhoDeResposta[] } }>(
        `/api/v1/conversations/${conversationId}/draft-reply`,
      ),
    enabled: active,
    refetchInterval: active ? 4000 : false,
    retry: false,
  });
  return {
    sugestao: sugestaoParaMostrar(query.data?.data.drafts),
    invalidar: () => qc.invalidateQueries({ queryKey: key }),
  };
}
