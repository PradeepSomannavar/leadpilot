"use client";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";

export interface MetricasDoOperador {
  dias: number;
  turnos: number;
  agiu: number;
  promessas: { declaradas: number; assumidas: number; semDono: number };
  quisAgirENaoPode: number;
}

export function useOperatorMetrics(enabled: boolean, agentId: string | null) {
  return useQuery({
    queryKey: ["ai", "operator-metrics", agentId] as const,
    queryFn: async () =>
      (
        await apiClient.get<{ data: MetricasDoOperador }>(
          `/api/v1/ai/operator-metrics?agent_id=${encodeURIComponent(agentId ?? "")}`,
        )
      ).data,
    enabled: enabled && agentId !== null,
  });
}
