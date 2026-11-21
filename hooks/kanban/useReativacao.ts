"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";

interface DecidirArgs {
  leadId: string;
  decision: "accept" | "dismiss";
  /** QUAL proposta estava na tela — a trava do servidor compara esta identidade. */
  proposalId: string;
}

/** A decisão humana sobre a proposta de retomada. */
export function useDecidirReativacao(pipelineId: string) {
  const qc = useQueryClient();
  const queryKey = ["board", pipelineId] as const;

  return useMutation({
    mutationFn: async ({ leadId, decision, proposalId }: DecidirArgs) => {
      return apiClient.post<{ data: { status: string; envio_agendado: boolean } }>(
        `/api/v1/leads/${leadId}/reactivation`,
        { decision, proposal_id: proposalId },
      );
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey });
      // ⚠️ AS DUAS QUERIES, e a segunda foi esquecida na primeira versão:
      void qc.invalidateQueries({ queryKey: ["reactivations"] });
    },
    onError: (e) => {
      // O 409 desta rota é INFORMAÇÃO, não falha: a proposta venceu ou já foi
      // decidida entre o render e o clique.
      showApiError(e);
      void qc.invalidateQueries({ queryKey });
      void qc.invalidateQueries({ queryKey: ["reactivations"] });
    },
  });
}
