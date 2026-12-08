"use client";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import type { StageRate } from "@/lib/metrics/taxa-da-etapa";

export interface TimeInStageRow {
  etapa_id: string;
  quantidade: number;
  horas_media: number | null;
  horas_mediana: number | null;
  com_carimbo: number;
  sem_carimbo: number;
}

export interface TimeInStageBlock {
  medida: "etapa atual";
  ancora: string;
  base: string;
  amostra: number;
  limite: number;
  truncado: boolean;
  etapas: TimeInStageRow[];
}

export interface RatesResponse {
  inicio: string;
  fim: string;
  dias: number;
  truncado: boolean;
  minimo_de_casos: number;
  taxas: StageRate[];
  tempo_na_etapa?: TimeInStageBlock;
}

export const ratesKey = (pipelineId: string) => ["stage-win-rates", pipelineId];

const route = (pipelineId: string) =>
  `/api/v1/pipelines/${encodeURIComponent(pipelineId)}/stages/win-rates`;

export function useStageRates(pipelineId: string) {
  return useQuery({
    queryKey: ratesKey(pipelineId),
    queryFn: () => apiClient.get<{ data: RatesResponse }>(route(pipelineId)).then((r) => r.data),
  });
}
