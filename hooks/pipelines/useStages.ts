"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";

import { boardKey } from "@/hooks/kanban/useBoard";

import { pipelineKey } from "./useAgentMapping";


const route = (pipelineId: string) =>
  `/api/v1/pipelines/${encodeURIComponent(pipelineId)}/stages`;

const fromStage = (pipelineId: string, stageId: string) =>
  `${route(pipelineId)}/${encodeURIComponent(stageId)}`;

export interface StagePatch {
  name?: string;
  is_won?: boolean;
  is_lost?: boolean;
  depois_de?: string | null;
  win_probability?: number | null;
  avisar_na_central?: boolean;
  expected_duration_hours?: number | null;
}

function useReread(pipelineId: string) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: pipelineKey(pipelineId) });
    void qc.invalidateQueries({ queryKey: boardKey(pipelineId) });
  };
}

export function useCreateStage(pipelineId: string) {
  const reread = useReread(pipelineId);
  return useMutation({
    mutationFn: (name: string) => apiClient.post<unknown>(route(pipelineId), { name }),
    onSettled: reread,
  });
}

export function useEditStage(pipelineId: string) {
  const reread = useReread(pipelineId);
  return useMutation({
    mutationFn: ({ stageId, patch }: { stageId: string; patch: StagePatch }) =>
      apiClient.patch<unknown>(fromStage(pipelineId, stageId), patch),
    onSettled: reread,
  });
}

export function useArchiveStage(pipelineId: string) {
  const reread = useReread(pipelineId);
  return useMutation({
    mutationFn: ({ stageId, destinoId: destinationId }: { stageId: string; destinoId: string | null }) =>
      apiClient.delete<unknown>(
        destinationId
          ? `${fromStage(pipelineId, stageId)}?destino=${encodeURIComponent(destinationId)}`
          : fromStage(pipelineId, stageId),
      ),
    onSettled: reread,
  });
}
