"use client";

/** A meta do mês e o progresso contra ela (issue #3025, fatia 1). */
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
  /**
   * As DUAS parcelas do período (fatia 2, item 1, da #3602): vendido único ×
   * recorrência nova mensal.
   */
  valores_do_periodo: ValoresDoPeriodo;
  motivo: "sem_meta" | null;
  explicacao: string | null;
}

export function useMetasDoMes(janela: { from: string; to: string }) {
  const qs = `?from=${encodeURIComponent(janela.from)}&to=${encodeURIComponent(janela.to)}`;
  return useQuery({
    queryKey: ["metrics", "metas", janela.from, janela.to],
    queryFn: async () =>
      apiClient.get<{ data: MetasDoMes }>(`/api/v1/metrics/metas${qs}`),
    staleTime: 30_000,
  });
}
