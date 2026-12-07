"use client";
import { useQueries, useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import { pipelineKey, type MappingState } from "@/hooks/pipelines/useAgentMapping";
import type { Pipeline } from "@/lib/kanban/types";


export interface TriggerStage {
  stageId: string;
  stageName: string;
  pipelineId: string;
  pipelineName: string;
  isPerda: boolean;
  settingsDoFunil: unknown;
}

export interface TriggerStages {
  etapas: TriggerStage[];
  carregando: boolean;
  falhou: boolean;
}

export function stageName(stage: TriggerStage): string {
  return `${stage.stageName} · ${stage.pipelineName}`;
}

export function stagesByPipeline(
  stages: TriggerStage[],
): Array<{ id: string; nome: string; etapas: TriggerStage[] }> {
  const pipelines: Array<{ id: string; nome: string; etapas: TriggerStage[] }> = [];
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

export function useTriggerStages(enabled = true): TriggerStages {
  const pipelines = useQuery({
    queryKey: ["pipelines"],
    queryFn: async () => apiClient.get<{ data: Pipeline[] }>("/api/v1/pipelines"),
    staleTime: 60_000,
    enabled: enabled,
  });

  const list = pipelines.data?.data ?? [];

  const byPipeline = useQueries({
    queries: list.map((pipeline) => ({
      queryKey: pipelineKey(pipeline.id),
      queryFn: () =>
        apiClient
          .get<{ data: MappingState }>(
            `/api/v1/pipelines/${encodeURIComponent(pipeline.id)}/agent-mapping`,
          )
          .then((r) => r.data),
      staleTime: 60_000,
      enabled: enabled,
    })),
  });

  const stages: TriggerStage[] = [];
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
