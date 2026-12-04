"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useT } from "@/hooks/i18n/useT";

interface BookArgs {
  conversation_id: string;
  enabled: boolean;
}

export function useMarcarComoExemplo() {
  const qc = useQueryClient();
  const t = useT();

  const book = useMutation({
    mutationFn: (args: BookArgs) =>
      apiClient.post<{ data: { id: string; usable_for_rag: boolean } }>(
        `/api/v1/conversations/${args.conversation_id}/usable-for-rag`,
        { enabled: args.enabled },
      ),
    onError: showApiError,
    onSuccess: (_data, args) => {
      qc.invalidateQueries({ queryKey: ["conversations"] });
      qc.invalidateQueries({ queryKey: ["conversation", args.conversation_id] });
      toast.success(
        args.enabled
          ? t("Conversation marked as an example for the AI.")
          : t("This conversation is no longer an example for the AI."),
      );
    },
  });

  const toggle = (conversation_id: string, enabled: boolean): void => {
    book.mutate({ conversation_id, enabled });
  };

  return { alternar: toggle, salvando: book.isPending };
}
