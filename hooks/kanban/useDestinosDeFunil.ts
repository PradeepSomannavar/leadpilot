"use client";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";

/** Uma etapa do funil de destino, como `GET /clone` devolve. */
export interface EtapaDeDestino {
  id: string;
  name: string;
  /** `numeric` no Postgres chega como string pelo PostgREST. */
  position: number | string | null;
  is_won: boolean;
  is_lost: boolean;
}

export interface DestinoDeFunil {
  id: string;
  name: string;
  /** As etapas NÃO arquivadas do funil, na ordem do quadro (issue #3643). */
  stages: EtapaDeDestino[];
}

/** As etapas que podem RECEBER o negócio — nem ganho, nem perda. */
export function etapasAbertasDoDestino(
  destino: DestinoDeFunil | null | undefined,
): EtapaDeDestino[] {
  if (!destino) return [];
  return (destino.stages ?? [])
    .filter((etapa) => !etapa.is_won && !etapa.is_lost)
    .sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0));
}

/**
 * Para onde este lead pode ir — `GET /api/v1/leads/[id]/clone`
 * (`pipeline.move_card`, agent+).
 */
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
