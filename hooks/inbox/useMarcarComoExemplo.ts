"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useT } from "@/hooks/i18n/useT";

interface MarcarArgs {
  conversation_id: string;
  enabled: boolean;
}

/** MARCA A CONVERSA COMO EXEMPLO PARA O AGENTE APRENDER (#3006). */
export function useMarcarComoExemplo() {
  const qc = useQueryClient();
  const t = useT();

  const marcar = useMutation({
    mutationFn: (args: MarcarArgs) =>
      apiClient.post<{ data: { id: string; usable_for_rag: boolean } }>(
        `/api/v1/conversations/${args.conversation_id}/usable-for-rag`,
        { enabled: args.enabled },
      ),
    onError: showApiError,
    onSuccess: (_data, args) => {
      qc.invalidateQueries({ queryKey: ["conversations"] });
      qc.invalidateQueries({ queryKey: ["conversation", args.conversation_id] });
      // O selo só aparece depois do refetch. Sem esta frase, o clique parece
      // não ter feito nada no instante em que mais importa.
      toast.success(
        args.enabled
          ? t("Conversation marked as an example for the AI.")
          : t("This conversation is no longer an example for the AI."),
      );
    },
  });

  const alternar = (conversation_id: string, enabled: boolean): void => {
    marcar.mutate({ conversation_id, enabled });
  };

  return { alternar, salvando: marcar.isPending };
}
