"use client";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import { useDefaultPipeline } from "@/hooks/pipelines/useDefaultPipeline";
import type { LoadedForecast } from "@/lib/leads/forecast";

export type PipelineForecast = LoadedForecast;

export function usePipelineForecast() {
  const pipeline = useDefaultPipeline(true);
  const pipelineId = pipeline.data?.pipeline.id;

  return useQuery({
    queryKey: ["previsao", "funil-padrao", pipelineId],
    enabled: !!pipelineId,
    staleTime: 60_000,
    queryFn: async (): Promise<PipelineForecast> => {
      const res = await apiClient.get<{ data: PipelineForecast }>(
        `/api/v1/pipelines/${encodeURIComponent(pipelineId as string)}/forecast`,
      );
      return res.data;
    },
  });
}
