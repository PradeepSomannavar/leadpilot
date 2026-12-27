"use client";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";

export interface CampaignPipeline {
  id: string;
  name: string;
  is_default: boolean;
  channel_session_id?: string | null;
}

export interface PipelineStage {
  id: string;
  name: string;
  position: number | null;
  is_won: boolean;
  is_lost: boolean;
}

export interface AvailableAgent {
  id: string;
  name: string;
  published_version_id?: string | null;
  archived_at?: string | null;
}

export function usePipelines() {
  return useQuery({
    queryKey: ["campanhas-funis"],
    queryFn: async () => (await apiClient.get<{ data: CampaignPipeline[] }>("/api/v1/pipelines")).data,
    staleTime: 60_000,
  });
}

export function useStages(pipelineId: string | null) {
  return useQuery({
    queryKey: ["campanhas-etapas", pipelineId],
    queryFn: async () =>
      (await apiClient.get<{ data: PipelineStage[] }>(`/api/v1/pipelines/${pipelineId}/stages`)).data,
    enabled: !!pipelineId,
    staleTime: 60_000,
  });
}

export function usePublishedAgents() {
  return useQuery({
    queryKey: ["campanhas-agentes"],
    queryFn: async () => {
      const r = await apiClient.get<{ data: AvailableAgent[] }>("/api/v1/ai/agents");
      return (r.data ?? []).filter((a) => !!a.published_version_id && !a.archived_at);
    },
    staleTime: 60_000,
  });
}
