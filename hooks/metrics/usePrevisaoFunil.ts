"use client";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import { useDefaultPipeline } from "@/hooks/pipelines/useDefaultPipeline";
import type { PrevisaoCarregada } from "@/lib/leads/previsao";

export type PrevisaoDoFunil = PrevisaoCarregada;

export function usePrevisaoFunil() {
  const pipeline = useDefaultPipeline(true);
  const pipelineId = pipeline.data?.pipeline.id;

  return useQuery({
    queryKey: ["previsao", "funil-padrao", pipelineId],
    enabled: !!pipelineId,
    staleTime: 60_000,
    queryFn: async (): Promise<PrevisaoDoFunil> => {
      const res = await apiClient.get<{ data: PrevisaoDoFunil }>(
        `/api/v1/pipelines/${encodeURIComponent(pipelineId as string)}/forecast`,
      );
      return res.data;
    },
  });
}
