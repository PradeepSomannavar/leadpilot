"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";

interface DecideArgs {
  leadId: string;
  decision: "accept" | "dismiss";
  proposalId: string;
}

export function useDecideReactivation(pipelineId: string) {
  const qc = useQueryClient();
  const queryKey = ["board", pipelineId] as const;

  return useMutation({
    mutationFn: async ({ leadId, decision, proposalId }: DecideArgs) => {
      return apiClient.post<{ data: { status: string; envio_agendado: boolean } }>(
        `/api/v1/leads/${leadId}/reactivation`,
        { decision, proposal_id: proposalId },
      );
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey });
      void qc.invalidateQueries({ queryKey: ["reactivations"] });
    },
    onError: (e) => {
      showApiError(e);
      void qc.invalidateQueries({ queryKey });
      void qc.invalidateQueries({ queryKey: ["reactivations"] });
    },
  });
}
