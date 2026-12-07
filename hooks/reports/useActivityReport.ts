"use client";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import type { ActivityReport } from "@/lib/reports/atividades";

export interface ReportWithWindow extends ActivityReport {
  window: { from: string; to: string };
}

export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function useActivityReport(days: number) {
  const tz = browserTimeZone();
  return useQuery({
    queryKey: ["reports", "activities", days, tz],
    queryFn: async () =>
      apiClient.get<{ data: ReportWithWindow }>(
        `/api/v1/reports/activities?days=${days}&tz=${encodeURIComponent(tz)}`,
      ),
    staleTime: 30_000,
  });
}
