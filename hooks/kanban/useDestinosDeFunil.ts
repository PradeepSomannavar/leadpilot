"use client";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";

export interface EtapaDeDestino {
  id: string;
  name: string;
  position: number | string | null;
  is_won: boolean;
  is_lost: boolean;
}

export interface DestinoDeFunil {
  id: string;
  name: string;
  stages: EtapaDeDestino[];
}

export function etapasAbertasDoDestino(
  destination: DestinoDeFunil | null | undefined,
): EtapaDeDestino[] {
  if (!destination) return [];
  return (destination.stages ?? [])
    .filter((stage) => !stage.is_won && !stage.is_lost)
    .sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0));
}

export function useDestinosDeFunil(leadId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["lead", leadId, "clone-destinos"],
    queryFn: async () =>
      apiClient.get<{ data: { pipelines: DestinoDeFunil[] } }>(
        `/api/v1/leads/${leadId}/clone`,
      ),
    enabled,
    staleTime: 30_000,
    select: (res) => res.data.pipelines,
  });
}
