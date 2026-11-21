"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import type { ConversationWithContact } from "@/hooks/inbox/useConversationsRealtime";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";

interface Args {
  contact_id: string;
  channel_session_id: string;
}

/** Continua o atendimento do MESMO contato por outro número da organização. */
export function useContinuarPorOutroNumero() {
  const qc = useQueryClient();
  const t = useT();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async (args: Args): Promise<string> => {
      const aberta = await apiClient.post<{ data: { conversation_id: string } }>(
        "/api/v1/conversations/open-with-contact",
        args,
      );
      const id = aberta.data.conversation_id;
      try {
        await apiClient.post(`/api/v1/conversations/${id}/claim`, { expected_assignee: null });
        toast.success(t("Support continues on the other number."));
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 409)) {
          showApiError(err);
          return id;
        }
        const conversa = await apiClient
          .get<{ data: ConversationWithContact }>(`/api/v1/conversations/${id}`)
          .then((r) => r.data)
          .catch(() => null);
        if (conversa?.assigned_to_user_id === user.id) {
          toast.success(t("Support continues on the other number."));
        } else {
          toast.info(
            `${t("The conversation on this number is with")} ${
              conversa?.assigned_to_user_name ?? t("another agent")
            }.`,
          );
        }
      }
      return id;
    },
    onError: showApiError,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["conversations"] });
    },
  });
}
