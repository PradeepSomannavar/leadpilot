"use client";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import type { LossReport } from "@/lib/metrics/perdas";

export interface LossesPayload extends LossReport {
  janela: { from: string; to: string };
  truncado: boolean;
}

export function useLossMetrics(enabled = true) {
  return useQuery({
    queryKey: ["metrics", "perdas"],
    queryFn: async () => apiClient.get<{ data: LossesPayload }>("/api/v1/metrics/lost"),
    staleTime: 30_000,
    enabled,
  });
}
