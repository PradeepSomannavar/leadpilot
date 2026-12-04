"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";

import { chaveDoQuadro } from "@/hooks/kanban/useBoard";

import { chaveDoFunil } from "./useAgentMapping";


const route = (pipelineId: string) =>
  `/api/v1/pipelines/${encodeURIComponent(pipelineId)}/stages`;

const fromStage = (pipelineId: string, stageId: string) =>
  `${route(pipelineId)}/${encodeURIComponent(stageId)}`;

export interface PatchDeEtapa {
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
    void qc.invalidateQueries({ queryKey: chaveDoFunil(pipelineId) });
    void qc.invalidateQueries({ queryKey: chaveDoQuadro(pipelineId) });
  };
}

export function useCriarEtapa(pipelineId: string) {
  const reread = useReread(pipelineId);
  return useMutation({
    mutationFn: (name: string) => apiClient.post<unknown>(route(pipelineId), { name }),
    onSettled: reread,
  });
}

export function useEditarEtapa(pipelineId: string) {
  const reread = useReread(pipelineId);
  return useMutation({
    mutationFn: ({ stageId, patch }: { stageId: string; patch: PatchDeEtapa }) =>
      apiClient.patch<unknown>(fromStage(pipelineId, stageId), patch),
    onSettled: reread,
  });
}

export function useArquivarEtapa(pipelineId: string) {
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
