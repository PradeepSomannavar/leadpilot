"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import type { Lead } from "@/lib/types/leads";
import type { CreateLeadInput } from "@/lib/schemas/leads";

/** O envelope da criação (issue #1751). */
export interface RespostaCriacaoDeLead {
  data: Lead;
  meta?: {
    avisos?: string[];
    negocio_aberto_existente?: { id: string; title: string };
  };
}

export function useCreateLead(pipelineId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: CreateLeadInput) =>
      apiClient.post<RespostaCriacaoDeLead>("/api/v1/leads", input),
    onError: showApiError,
    onSettled: () => qc.invalidateQueries({ queryKey: ["board", pipelineId] }),
  });
}
