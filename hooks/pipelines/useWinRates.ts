"use client";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import type { TaxaDaEtapa } from "@/lib/metrics/taxa-da-etapa";

export interface LinhaDeTempoNaEtapa {
  etapa_id: string;
  quantidade: number;
  horas_media: number | null;
  horas_mediana: number | null;
  com_carimbo: number;
  sem_carimbo: number;
}

export interface BlocoDeTempoNaEtapa {
  medida: "etapa atual";
  ancora: string;
  base: string;
  amostra: number;
  limite: number;
  truncado: boolean;
  etapas: LinhaDeTempoNaEtapa[];
}

export interface RespostaDasTaxas {
  inicio: string;
  fim: string;
  dias: number;
  truncado: boolean;
  minimo_de_casos: number;
  taxas: TaxaDaEtapa[];
  tempo_na_etapa?: BlocoDeTempoNaEtapa;
}

export const chaveDasTaxas = (pipelineId: string) => ["stage-win-rates", pipelineId];

const route = (pipelineId: string) =>
  `/api/v1/pipelines/${encodeURIComponent(pipelineId)}/stages/win-rates`;

export function useTaxasDasEtapas(pipelineId: string) {
  return useQuery({
    queryKey: chaveDasTaxas(pipelineId),
    queryFn: () => apiClient.get<{ data: RespostaDasTaxas }>(route(pipelineId)).then((r) => r.data),
  });
}
