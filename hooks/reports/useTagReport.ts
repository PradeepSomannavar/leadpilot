"use client";
import { useQuery } from "@tanstack/react-query";

import { fusoDoNavegador } from "@/hooks/reports/useActivityReport";
import { apiClient } from "@/lib/api/client";
import { janelaDeDias, type RelatorioPorEtiqueta } from "@/lib/reports/etiquetas";

/** `GET /api/v1/reports/tags?de&ate&tz` (#1888) — a tela da #1891. */
export function useTagReport(dias: number) {
  const tz = fusoDoNavegador();
  const { de, ate } = janelaDeDias(dias);
  return useQuery({
    queryKey: ["reports", "tags", de, ate, tz],
    queryFn: async () =>
      apiClient.get<{ data: RelatorioPorEtiqueta }>(
        `/api/v1/reports/tags?de=${de}&ate=${ate}&tz=${encodeURIComponent(tz)}`,
      ),
    staleTime: 30_000,
  });
}
