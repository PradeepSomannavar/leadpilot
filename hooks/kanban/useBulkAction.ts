"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import type { BulkLeadActionInput } from "@/lib/schemas/leads";
import { releaseLocalEcho, markLocalEcho } from "@/lib/kanban/local-echo";
import { idBatches } from "@/lib/kanban/selection";

export function useBulkAction(pipelineId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: BulkLeadActionInput) => {
      for (const leadId of input.lead_ids) markLocalEcho(leadId);

      const batches = idBatches(input.lead_ids);
      let applied = 0;
      for (const lead_ids of batches) {
        try {
          const response = await apiClient.post<{ data: { updated_count: number } }>(
            "/api/v1/leads/bulk",
            { ...input, lead_ids } as BulkLeadActionInput,
          );
          applied += response.data.updated_count;
        } catch (error) {
          if (batches.length > 1) {
            toast.warning(
              `${applied} of ${input.lead_ids.length} had already been changed — the rest weren't.`,
            );
          }
          throw error;
        }
      }
      return { data: { updated_count: applied } };
    },
    onError: showApiError,
    onSettled: (_data, _err, input) => {
      for (const leadId of input.lead_ids) releaseLocalEcho(leadId);
      qc.invalidateQueries({ queryKey: ["board", pipelineId] });
    },
  });
}
