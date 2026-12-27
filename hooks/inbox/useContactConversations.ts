"use client";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import type { Conversation } from "@/lib/types/messaging";

export type ContactConversation = Pick<
  Conversation,
  "id" | "channel_session_id" | "status" | "last_message_at" | "assigned_to_user_name"
> & {
  channel_sessions?: {
    phone_number: string | null;
    display_name: string | null;
    provider: string | null;
  } | null;
};

export function useContactConversations(contactId: string | null | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ["conversas-do-contato", contactId],
    queryFn: async () => {
      const qs = new URLSearchParams({ contact_id: contactId as string, limit: "20" });
      const res = await apiClient.get<{ data: ContactConversation[] }>(`/api/v1/conversations?${qs.toString()}`);
      return res.data;
    },
    enabled: enabled && !!contactId,
    staleTime: 30_000,
  });
}
