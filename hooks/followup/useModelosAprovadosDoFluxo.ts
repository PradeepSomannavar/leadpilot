"use client";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import type { ApprovedFlowTemplate } from "@/lib/followup/modelos-aprovados";

export function useModelosAprovadosDoFluxo() {
  return useQuery({
    queryKey: ["followup-modelos-aprovados"],
    queryFn: async () =>
      apiClient.get<{ data: ApprovedFlowTemplate[] }>("/api/v1/ai/followup-flows/modelos-aprovados"),
    staleTime: 60_000,
    select: (res) => res.data,
  });
}
