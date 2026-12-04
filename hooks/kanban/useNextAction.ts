"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { liberarEcoLocal, marcarEcoLocal } from "@/lib/kanban/local-echo";

interface DecideArgs {
  leadId: string;
  decision: "approve" | "dismiss";
  approvedSeq: number;
}

export function useDecidirProximaAcao(pipelineId: string) {
  const qc = useQueryClient();
  const queryKey = ["board", pipelineId] as const;

  return useMutation({
    mutationFn: async ({ leadId, decision, approvedSeq }: DecideArgs) => {
      marcarEcoLocal(leadId);
      return apiClient.post<{ data: { lead_id: string; decision: string } }>(
        `/api/v1/leads/${leadId}/next-action`,
        { decision, approved_seq: approvedSeq },
      );
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409) {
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
