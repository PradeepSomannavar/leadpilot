"use client";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import type { RelatorioDeAtividades } from "@/lib/reports/atividades";

export interface RelatorioComJanela extends RelatorioDeAtividades {
  window: { from: string; to: string };
}

export function fusoDoNavegador(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function useActivityReport(days: number) {
  const tz = fusoDoNavegador();
  return useQuery({
    queryKey: ["reports", "activities", days, tz],
    queryFn: async () =>
      apiClient.get<{ data: RelatorioComJanela }>(
        `/api/v1/reports/activities?days=${days}&tz=${encodeURIComponent(tz)}`,
      ),
    staleTime: 30_000,
  });
}
