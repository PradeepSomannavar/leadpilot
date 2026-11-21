"use client";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import { useDefaultPipeline } from "@/hooks/pipelines/useDefaultPipeline";
import type { PrevisaoCarregada } from "@/lib/leads/previsao";

/** A previsão de um funil, com o id do funil que a originou (e `truncado` quando é um recorte). */
export type PrevisaoDoFunil = PrevisaoCarregada;

/**
 * A previsão ponderada do funil padrão da organização (issue #1535) — é o que
 * o painel "Previsão" de `/app/metrics` mostra.
 */
export function usePrevisaoFunil() {
  const funil = useDefaultPipeline(true);
  const pipelineId = funil.data?.pipeline.id;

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
