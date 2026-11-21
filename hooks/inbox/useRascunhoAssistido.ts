"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import { sugestaoParaMostrar } from "@/lib/agent-engine/agent/sugestao-de-resposta";

/** O rascunho assistido como ele chega de `/conversations/:id/draft-reply`. */
export interface RascunhoDeResposta {
  id: string;
  revision: string;
  status: string;
  original_body: string | null;
  edited_body: string | null;
  error_code: string | null;
  proposals: Array<{ tool: string; arguments: unknown }>;
}

/**
 * A chave da consulta dos rascunhos da conversa — UMA, para os dois lugares que
 * precisam do mesmo dado (issue #3027).
 */
export function chaveDosRascunhos(conversationId: string) {
  return ["reply-drafts", conversationId] as const;
}

/** Os rascunhos assistidos de uma conversa, com o poll de 4s de sempre. */
export function useRascunhoAssistido(conversationId: string, ativo = true) {
  const qc = useQueryClient();
  const chave = chaveDosRascunhos(conversationId);
  const query = useQuery({
    queryKey: chave,
    queryFn: () =>
      apiClient.get<{ data: { drafts: RascunhoDeResposta[] } }>(
        `/api/v1/conversations/${conversationId}/draft-reply`,
      ),
    enabled: ativo,
    refetchInterval: ativo ? 4000 : false,
    retry: false,
  });
  return {
    /** A sugestão que merece a faixa — `undefined` = não há bloco a montar. */
    sugestao: sugestaoParaMostrar(query.data?.data.drafts),
    /**
     * Relê os rascunhos agora. Quem gera uma sugestão (o botão de ícone, pelo
     * `POST` do mesmo caminho) chama isto em vez de mexer na chave por fora:
     */
    invalidar: () => qc.invalidateQueries({ queryKey: chave }),
  };
}
