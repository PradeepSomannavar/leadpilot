"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { liberarEcoLocal, marcarEcoLocal } from "@/lib/kanban/local-echo";

interface DecidirArgs {
  leadId: string;
  decision: "approve" | "dismiss";
  /** QUAL proposta estava na tela — a trava do servidor compara esta identidade. */
  approvedSeq: number;
}

/** A decisão humana sobre a próxima ação proposta pelo agente. */
export function useDecidirProximaAcao(pipelineId: string) {
  const qc = useQueryClient();
  const queryKey = ["board", pipelineId] as const;

  return useMutation({
    mutationFn: async ({ leadId, decision, approvedSeq }: DecidirArgs) => {
      // Decidir muda o lead (a atividade carimba `last_activity_at`), então é
      // eco local como qualquer outra mutação — senão o card pulsa na cara de …
      marcarEcoLocal(leadId);
      return apiClient.post<{ data: { lead_id: string; decision: string } }>(
        `/api/v1/leads/${leadId}/next-action`,
        { decision, approved_seq: approvedSeq },
      );
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409) {
        // A proposta mudou (ou sumiu): recarregar é o que mostra a nova.
        qc.invalidateQueries({ queryKey });
      }
      showApiError(err);
    },
    onSettled: (_data, _err, args) => {
      liberarEcoLocal(args.leadId);
      qc.invalidateQueries({ queryKey });
    },
  });
}
