"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { LeadStage } from "@/lib/agent-engine/agent/lead-state";
import { apiClient } from "@/lib/api/client";
import type { FluxoDeEtapa } from "@/lib/followup/fluxos-da-etapa";


export interface EtapaDoFunil {
  id: string;
  name: string;
  is_won: boolean;
  is_lost: boolean;
  win_probability?: number | null;
  avisar_na_central?: boolean;
  expected_duration_hours?: number | null;
  last_change_actor_kind?: string | null;
  last_change_at?: string | null;
  fluxos?: FluxoDeEtapa[];
}

export type MapaDoAgente = Record<LeadStage, string | null>;

export interface EstadoDoMapeamento {
  etapas: EtapaDoFunil[];
  mapeamento: MapaDoAgente;
}

export const chaveDoFunil = (pipelineId: string) => ["agent-mapping", pipelineId];
const key = chaveDoFunil;
const route = (pipelineId: string) =>
  `/api/v1/pipelines/${encodeURIComponent(pipelineId)}/agent-mapping`;

export function useAgentMapping(pipelineId: string) {
  return useQuery({
    queryKey: key(pipelineId),
    queryFn: () =>
      apiClient.get<{ data: EstadoDoMapeamento }>(route(pipelineId)).then((r) => r.data),
  });
}

export function useSaveAgentMapping(pipelineId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (mapping: MapaDoAgente) =>
      apiClient
        .put<{ data: EstadoDoMapeamento }>(route(pipelineId), { mapeamento: mapping })
        .then((r) => r.data),
    onSuccess: (state) => qc.setQueryData(key(pipelineId), state),
    onError: () => {
      void qc.invalidateQueries({ queryKey: key(pipelineId) });
    },
  });
}
