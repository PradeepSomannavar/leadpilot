"use client";
import { useQuery } from "@tanstack/react-query";

import { fusoDoNavegador } from "@/hooks/reports/useActivityReport";
import { apiClient } from "@/lib/api/client";
import { dayWindow, type ReportByTag } from "@/lib/reports/etiquetas";

export function useTagReport(days: number) {
  const tz = fusoDoNavegador();
  const { de: from, ate: until } = dayWindow(days);
  return useQuery({
    queryKey: ["reports", "tags", from, until, tz],
    queryFn: async () =>
      apiClient.get<{ data: ReportByTag }>(
        `/api/v1/reports/tags?de=${from}&ate=${until}&tz=${encodeURIComponent(tz)}`,
      ),
    staleTime: 30_000,
  });
}
