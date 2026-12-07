"use client";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import type { WinBucket, Granularity } from "@/lib/metrics/serie-temporal";

export interface TimeSeries {
  window: { from: string; to: string };
  granularidade: Granularity;
  baldes: WinBucket[];
  total: number;
  truncado: boolean;
}

export function useTimeSeries(granularity: Granularity) {
  return useQuery({
    queryKey: ["metrics", "serie", granularity],
    queryFn: async () =>
      apiClient.get<{ data: TimeSeries }>(
        `/api/v1/metrics/serie?granularidade=${encodeURIComponent(granularity)}`,
      ),
    staleTime: 30_000,
  });
}
