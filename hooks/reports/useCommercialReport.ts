"use client";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import type { RespostaDoRelatorioComercial } from "@/lib/relatorios/comercial";

/**
 * `GET /api/v1/reports/comercial?de&ate` — os rankings de negócios ganhos da
 * tela de Faturamento (#4280).
 */
export function useCommercialReport(periodo: { de: string; ate: string }) {
  return useQuery({
    queryKey: ["reports", "comercial", periodo.de, periodo.ate],
    queryFn: async () =>
      apiClient.get<{ data: RespostaDoRelatorioComercial }>(
        `/api/v1/reports/comercial?de=${encodeURIComponent(periodo.de)}&ate=${encodeURIComponent(periodo.ate)}`,
      ),
    staleTime: 30_000,
  });
}
