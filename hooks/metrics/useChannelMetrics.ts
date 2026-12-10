"use client";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import type { ChannelRow } from "@/lib/metrics/channels";

export interface ChannelMetrics {
  window: { from: string; to: string };
  owner_user_id: string | null;
  channels: ChannelRow[];
}

export function useChannelMetrics(owner: string | null) {
  const qs = owner ? `?owner_user_id=${encodeURIComponent(owner)}` : "";
  return useQuery({
    queryKey: ["metrics", "channels", owner ?? "all"],
    queryFn: async () => apiClient.get<{ data: ChannelMetrics }>(`/api/v1/metrics/channels${qs}`),
    staleTime: 30_000,
  });
}
