"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { useRealtimeChannel } from "@/hooks/realtime/useRealtimeChannel";

import { apiClient } from "@/lib/api/client";
import { usePermission } from "@/hooks/auth/AuthProvider";

/**
 * O ATENDIMENTO CONJUNTO (issue #2542) — a tela lê e escreve pela rota
 * `/api/v1/conversations/[id]/participants`, e SÓ por ela.
 */
export interface ParticipanteDaConversa {
  id: string;
  user_id: string;
  invited_by: string | null;
  joined_at: string;
}

/** A chave da lista. Exportada porque o convite invalida EXATAMENTE esta. */
export function chaveDosParticipantes(conversationId: string) {
  return ["conversation", conversationId, "participants"] as const;
}

/** Quem participa ativamente desta conversa (o `left_at` já vem filtrado na rota). */
export function useParticipantesDaConversa(conversationId: string, enabled = true) {
  const podeConsultar = usePermission("inbox.participantes.view");
  const qc = useQueryClient();
  const onChange = useCallback(() => {
    void qc.invalidateQueries({ queryKey: chaveDosParticipantes(conversationId) });
  }, [qc, conversationId]);
  // A escrita do vínculo toca updated_at da conversa na mesma transação.
  // Dono e gestor recebem esse evento sem ganhar SELECT na participação alheia.
  useRealtimeChannel({
    name: `participantes-da-conversa-${conversationId}`,
    postgresChanges: conversationId ? {
      event: "UPDATE", schema: "public", table: "conversations", filter: `id=eq.${conversationId}`,
    } : undefined,
    onChange,
    enabled: enabled && podeConsultar && !!conversationId,
  });
  return useQuery({
    queryKey: chaveDosParticipantes(conversationId),
    queryFn: async () =>
      apiClient.get<{ data: { participantes: ParticipanteDaConversa[] } }>(
        `/api/v1/conversations/${conversationId}/participants`,
      ),
    enabled: enabled && podeConsultar && conversationId.length > 0,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    select: (res) => res.data.participantes,
  });
}

/**
 * Convidar um colega. A escrita vai só com `{ user_id }`: organização e conversa
 * são inferidas no servidor (cookie de sessão + `id` do caminho), nunca do corpo …
 */
export function useConvidarParticipante(conversationId: string) {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: async (userId: string) =>
      apiClient.post<{ data: { participante: ParticipanteDaConversa } }>(
        `/api/v1/conversations/${conversationId}/participants`,
        { user_id: userId },
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: chaveDosParticipantes(conversationId) });
      qc.invalidateQueries({ queryKey: ["conversations"] });
      qc.invalidateQueries({ queryKey: ["conversation-counts"] });
    },
  });
}

/** Saída e remoção usam a mesma porta; a autorização é revalidada no servidor. */
export function useRemoverParticipante(conversationId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => apiClient.delete<{ data: { removidos: number } }>(
      `/api/v1/conversations/${conversationId}/participants`, { user_id: userId },
    ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: chaveDosParticipantes(conversationId) });
      void qc.invalidateQueries({ queryKey: ["conversations"] });
      void qc.invalidateQueries({ queryKey: ["conversation-counts"] });
    },
  });
}
