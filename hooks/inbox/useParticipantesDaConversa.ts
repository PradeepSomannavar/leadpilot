"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { useRealtimeChannel } from "@/hooks/realtime/useRealtimeChannel";

import { apiClient } from "@/lib/api/client";
import { usePermission } from "@/hooks/auth/AuthProvider";

export interface ParticipanteDaConversa {
  id: string;
  user_id: string;
  invited_by: string | null;
  joined_at: string;
}

export function chaveDosParticipantes(conversationId: string) {
  return ["conversation", conversationId, "participants"] as const;
}

export function useParticipantesDaConversa(conversationId: string, enabled = true) {
  const canQuery = usePermission("inbox.participantes.view");
  const qc = useQueryClient();
  const onChange = useCallback(() => {
    void qc.invalidateQueries({ queryKey: chaveDosParticipantes(conversationId) });
  }, [qc, conversationId]);
  useRealtimeChannel({
    name: `participantes-da-conversa-${conversationId}`,
    postgresChanges: conversationId ? {
      event: "UPDATE", schema: "public", table: "conversations", filter: `id=eq.${conversationId}`,
    } : undefined,
    onChange,
    enabled: enabled && canQuery && !!conversationId,
  });
  return useQuery({
    queryKey: chaveDosParticipantes(conversationId),
    queryFn: async () =>
      apiClient.get<{ data: { participantes: ParticipanteDaConversa[] } }>(
        `/api/v1/conversations/${conversationId}/participants`,
      ),
    enabled: enabled && canQuery && conversationId.length > 0,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    select: (res) => res.data.participantes,
  });
}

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
