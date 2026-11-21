"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";

interface PauseArgs {
  conversation_id: string;
}

interface PauseResponse {
  data: { paused: boolean; assumiu_ao_pausar: boolean };
}

/** Pausa o atendimento automático nesta conversa — o lado que faltava do par. */
export function usePauseAiAttendance() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: async (args: PauseArgs) =>
      apiClient.post<PauseResponse>(
        `/api/v1/conversations/${args.conversation_id}/pause-ai`,
        {},
      ),
    onError: (err) => showApiError(err),
    onSuccess: (_data, args) => {
      qc.invalidateQueries({ queryKey: ["conversations"] });
      qc.invalidateQueries({ queryKey: ["conversation", args.conversation_id] });
      qc.invalidateQueries({ queryKey: ["conversation-counts"] });
    },
  });
}
