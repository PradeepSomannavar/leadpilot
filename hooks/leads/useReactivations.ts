"use client";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import type { ReactivationLive } from "@/app/api/v1/leads/reactivations/route";

/** As propostas de retomada vivas da org, para o board. */
export function useReactivations() {
  return useQuery({
    queryKey: ["reactivations"] as const,
    queryFn: async () => {
      const res = await apiClient.get<{ data: { items: ReactivationLive[] } }>(
        "/api/v1/leads/reactivations",
      );
      return (res as { data?: { items?: ReactivationLive[] } }).data?.items ?? [];
    },
    // O prazo corre: uma proposta que venceu há 10 minutos não pode continuar
    // oferecendo botão. 60s é folga suficiente para a menor janela útil.
    refetchInterval: 60_000,
  });
}
