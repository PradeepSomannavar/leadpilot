"use client";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import type { EvolutionPayload } from "@/lib/ai/evolution/aggregate";

export interface EvolutionRange {
  from: string;
  to: string;
}

export function useEvolution(range?: EvolutionRange) {
  const qs = range ? `?from=${range.from}&to=${range.to}` : "";
  return useQuery({
    queryKey: ["evolution", range?.from ?? null, range?.to ?? null],
    queryFn: () =>
      apiClient
        .get<{ data: EvolutionPayload }>(`/api/v1/ai/evolution${qs}`)
        .then((r) => r.data),
  });
}
