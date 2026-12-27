"use client";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import type { ReactivationLive } from "@/app/api/v1/leads/reactivations/route";

export function useReactivations() {
  return useQuery({
    queryKey: ["reactivations"] as const,
    queryFn: async () => {
      const res = await apiClient.get<{ data: { items: ReactivationLive[] } }>(
        "/api/v1/leads/reactivations",
      );
      return (res as { data?: { items?: ReactivationLive[] } }).data?.items ?? [];
    },
    refetchInterval: 60_000,
  });
}
