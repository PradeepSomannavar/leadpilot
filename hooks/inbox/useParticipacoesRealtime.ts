"use client";
import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { scheduleConversationReload } from "@/hooks/inbox/recargaDasConversas";
import { useRealtimeChannel } from "@/hooks/realtime/useRealtimeChannel";

export function useConversationParticipantsRealtime(userId: string | null, orgId: string | null) {
  const qc = useQueryClient();
  const onChange = useCallback((payload: unknown) => {
    scheduleConversationReload(qc);
    void qc.invalidateQueries({ queryKey: ["conversation-counts"] });
    const row = (payload as { new?: { conversation_id?: string } } | null)?.new;
    if (row?.conversation_id) {
      void qc.resetQueries({ queryKey: ["conversation", row.conversation_id] });
      void qc.resetQueries({ queryKey: ["messages", row.conversation_id] });
    } else {
      void qc.resetQueries({ queryKey: ["conversation"] });
      void qc.resetQueries({ queryKey: ["messages"] });
    }
  }, [qc]);
  useRealtimeChannel({
    name: `participacoes-${orgId ?? "sem-org"}-${userId ?? "sem-usuario"}`,
    postgresChanges: userId ? {
      event: "*", schema: "public", table: "conversation_participants", filter: `user_id=eq.${userId}`,
    } : undefined,
    onChange,
    enabled: !!userId && !!orgId,
  });
}
