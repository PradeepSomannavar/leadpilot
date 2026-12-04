"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import { randomId } from "@/lib/random-id";
import type { Citation } from "@/lib/ai/citations/types";
import type { CaseChatAuthorKind } from "@/lib/ai/conversa-do-caso/vocabulario";

export interface CaseChatMessage {
  id: string;
  turn_id: string;
  author_kind: CaseChatAuthorKind;
  author_user_id: string | null;
  body: string | null;
  error_code: string | null;
  agent_id: string | null;
  service_stale: boolean;
  redacted_at: string | null;
  created_at: string;
}

export interface CaseChatPersona {
  fonte: string;
  nome: string | null;
  motivo: string | null;
}

export interface CaseChatEstado {
  caso_obsoleto: boolean | null;
  contato_bloqueado: boolean | null;
  contato_anonimizado: boolean | null;
  status: string | null;
  ia_configurada: boolean | null;
}

export interface CaseChatData {
  mensagens: CaseChatMessage[];
  persona: CaseChatPersona | null;
  estado: CaseChatEstado;
}

export function useCaseChat(caseId: string | null) {
  return useQuery({
    queryKey: ["ai-case-chat", caseId],
    enabled: caseId !== null,
    refetchInterval: 15_000,
    retry: false,
    queryFn: () =>
      apiClient
        .get<{ data: CaseChatData }>(`/api/v1/ai/cases/${caseId}/chat`)
        .then((r) => r.data),
  });
}

export function useAskCase() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, pergunta: question }: { id: string; pergunta: string }) =>
      apiClient
        .post<{
          data: { turn_id: string; citacoes?: Citation[] };
        }>(
          `/api/v1/ai/cases/${id}/chat`,
          { turn_id: randomId(), pergunta: question },
          { timeoutMs: 90_000 },
        )
        .then((r) => r.data),
    onSettled: (_data, _error, vars) => {
      qc.invalidateQueries({ queryKey: ["ai-case-chat", vars.id] });
    },
  });
}
