"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";

interface ModeArgs {
  conversation_id: string;
  ligado: boolean;
}

interface ModeResponse {
  data: { ai_com_dono: boolean; dono_preservado: string | null };
}

export function useAiWithOwner() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: async (args: ModeArgs) =>
      apiClient.post<ModeResponse>(`/api/v1/conversations/${args.conversation_id}/ai-with-owner`, {
        ligado: args.ligado,
      }),
    onError: (err) => showApiError(err),
    onSuccess: (_data, args) => {
      qc.invalidateQueries({ queryKey: ["conversations"] });
      qc.invalidateQueries({ queryKey: ["conversation", args.conversation_id] });
    },
  });
}
