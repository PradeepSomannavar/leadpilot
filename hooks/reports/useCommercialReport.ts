"use client";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import type { CommercialReportResponse } from "@/lib/reports/builder/commercial";

export function useCommercialReport(period: { de: string; ate: string }) {
  return useQuery({
    queryKey: ["reports", "comercial", period.de, period.ate],
    queryFn: async () =>
      apiClient.get<{ data: CommercialReportResponse }>(
        `/api/v1/reports/comercial?de=${encodeURIComponent(period.de)}&ate=${encodeURIComponent(period.ate)}`,
      ),
    staleTime: 30_000,
  });
}
