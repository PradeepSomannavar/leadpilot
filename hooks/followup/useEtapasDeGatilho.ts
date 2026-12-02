"use client";
import { useQueries, useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import { chaveDoFunil, type EstadoDoMapeamento } from "@/hooks/pipelines/useAgentMapping";
import type { Pipeline } from "@/lib/kanban/types";


export interface EtapaDeGatilho {
  stageId: string;
  stageName: string;
  pipelineId: string;
  pipelineName: string;
  isPerda: boolean;
  settingsDoFunil: unknown;
}

export interface EtapasDeGatilho {
  etapas: EtapaDeGatilho[];
  carregando: boolean;
  falhou: boolean;
}

export function nomeDaEtapa(stage: EtapaDeGatilho): string {
  return `${stage.stageName} · ${stage.pipelineName}`;
}

export function etapasPorFunil(
  stages: EtapaDeGatilho[],
): Array<{ id: string; nome: string; etapas: EtapaDeGatilho[] }> {
  const pipelines: Array<{ id: string; nome: string; etapas: EtapaDeGatilho[] }> = [];
  for (const stage of stages) {
    let group = pipelines.find((f) => f.id === stage.pipelineId);
    if (!group) {
      group = { id: stage.pipelineId, nome: stage.pipelineName, etapas: [] };
      pipelines.push(group);
    }
    group.etapas.push(stage);
  }
  return pipelines;
}

export function useEtapasDeGatilho(enabled = true): EtapasDeGatilho {
  const pipelines = useQuery({
    queryKey: ["pipelines"],
    queryFn: async () => apiClient.get<{ data: Pipeline[] }>("/api/v1/pipelines"),
    staleTime: 60_000,
    enabled: enabled,
  });

  const list = pipelines.data?.data ?? [];

  const byPipeline = useQueries({
    queries: list.map((pipeline) => ({
      queryKey: chaveDoFunil(pipeline.id),
      queryFn: () =>
        apiClient
          .get<{ data: EstadoDoMapeamento }>(
            `/api/v1/pipelines/${encodeURIComponent(pipeline.id)}/agent-mapping`,
          )
          .then((r) => r.data),
      staleTime: 60_000,
      enabled: enabled,
    })),
  });

  const stages: EtapaDeGatilho[] = [];
  list.forEach((pipeline, i) => {
    for (const stage of byPipeline[i]?.data?.etapas ?? []) {
      stages.push({
        stageId: stage.id,
        stageName: stage.name,
        pipelineId: pipeline.id,
        pipelineName: pipeline.name,
        isPerda: stage.is_lost === true,
        settingsDoFunil: (pipeline as { settings?: unknown }).settings ?? null,
      });
    }
  });

  return {
    etapas: stages,
    carregando: pipelines.isLoading || byPipeline.some((q) => q.isLoading),
    falhou: pipelines.isError || byPipeline.some((q) => q.isError),
  };
}
