"use client";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import type { Conversation } from "@/lib/types/messaging";

/**
 * O mínimo que a lista precisa de cada conversa do contato — o que a rota
 * `GET /api/v1/conversations?contact_id=…` já devolve (`SELECT_COLS` do …
 */
export type ConversaDoContato = Pick<
  Conversation,
  "id" | "channel_session_id" | "status" | "last_message_at" | "assigned_to_user_name"
> & {
  channel_sessions?: {
    phone_number: string | null;
    display_name: string | null;
    provider: string | null;
  } | null;
};

/** AS OUTRAS CONVERSAS DO MESMO CONTATO (#4312, defeito 3). */
export function useConversasDoContato(contactId: string | null | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ["conversas-do-contato", contactId],
    queryFn: async () => {
      const qs = new URLSearchParams({ contact_id: contactId as string, limit: "20" });
      const res = await apiClient.get<{ data: ConversaDoContato[] }>(`/api/v1/conversations?${qs.toString()}`);
      return res.data;
    },
    enabled: enabled && !!contactId,
    staleTime: 30_000,
  });
}
