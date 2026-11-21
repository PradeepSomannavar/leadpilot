"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import type { BulkLeadActionInput } from "@/lib/schemas/leads";
import { liberarEcoLocal, marcarEcoLocal } from "@/lib/kanban/local-echo";
import { lotesDeIds } from "@/lib/kanban/selecao";

export function useBulkAction(pipelineId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: BulkLeadActionInput) => {
      // O terceiro caminho de mutação — e o que eu tinha esquecido:
      for (const leadId of input.lead_ids) marcarEcoLocal(leadId);

      // A rota recusa acima de 50 ids por chamada, e "selecionar a etapa
      // inteira" passou a tornar isso comum:
      const lotes = lotesDeIds(input.lead_ids);
      let aplicados = 0;
      for (const lead_ids of lotes) {
        try {
          const resposta = await apiClient.post<{ data: { updated_count: number } }>(
            "/api/v1/leads/bulk",
            { ...input, lead_ids } as BulkLeadActionInput,
          );
          aplicados += resposta.data.updated_count;
        } catch (erro) {
          if (lotes.length > 1) {
            toast.warning(
              `${aplicados} of ${input.lead_ids.length} had already been changed — the rest weren't.`,
            );
          }
          throw erro;
        }
      }
      return { data: { updated_count: aplicados } };
    },
    onError: showApiError,
    onSettled: (_data, _err, input) => {
      for (const leadId of input.lead_ids) liberarEcoLocal(leadId);
      qc.invalidateQueries({ queryKey: ["board", pipelineId] });
    },
  });
}
