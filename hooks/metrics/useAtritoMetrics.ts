"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import type { RawFriction, Pair } from "@/lib/metrics/atrito";

export interface FrictionMetrics {
  window: { from: string; to: string };
  escopo: RawFriction["escopo"];
  pares: Pair[];
  regua: { abandono_horas: number; default: number };
  componentes: { cliente: RawFriction["cliente"]; empresa: RawFriction["empresa"] };
}

export function useSaveAbandonmentSchedule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (abandonment_hours: number) =>
      apiClient.patch<{ data: { abandono_horas: number } }>("/api/v1/metrics/friction", {
        abandono_horas: abandonment_hours,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["metrics", "atrito"] }),
  });
}

export function useFrictionMetrics() {
  return useQuery({
    queryKey: ["metrics", "atrito"],
    queryFn: async () => apiClient.get<{ data: FrictionMetrics }>("/api/v1/metrics/friction"),
    staleTime: 30_000,
  });
}
