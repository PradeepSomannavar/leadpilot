"use client";

import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import type { ValoresDoPeriodo } from "@/lib/metrics/valores-do-periodo";

export interface MetaDoMes {
  id: string;
  escopo: "empresa" | "funil";
  pipeline_id: string | null;
  pipeline_nome: string | null;
  alvo: number;
  realizado: number;
  percentual: number;
  falta: number;
  atingida: boolean;
}

export interface MetasDoMes {
  window: { from: string; to: string };
  periodo: string;
  indicador: string;
  metas: MetaDoMes[];
  valores_do_periodo: ValoresDoPeriodo;
  motivo: "sem_meta" | null;
  explicacao: string | null;
}

export function useMetasDoMes(window: { from: string; to: string }) {
  const qs = `?from=${encodeURIComponent(window.from)}&to=${encodeURIComponent(window.to)}`;
  return useQuery({
    queryKey: ["metrics", "metas", window.from, window.to],
    queryFn: async () =>
      apiClient.get<{ data: MetasDoMes }>(`/api/v1/metrics/metas${qs}`),
    staleTime: 30_000,
  });
}
