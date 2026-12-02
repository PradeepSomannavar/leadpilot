"use client";

import { useQuery } from "@tanstack/react-query";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";

export interface HorariosLivresResposta {
  slots: Array<{ inicio: string; fim: string }>;
  fuso_da_regra: string;
  publicou_horarios: boolean;
  fuso_suposto: boolean;
  google_cobertura_parcial?: boolean;
  fontes_defasadas?: Array<{ nome?: string; desde?: string }>;
}

export interface HorariosLivresFiltro {
  event_type_id: string;
  owner_user_id?: string;
  /** ISO-8601. */
  de: string;
  ate: string;
  duracao_minutos?: number;
}

export function useHorariosLivres(filter: HorariosLivresFiltro | null) {
  return useQuery({
    queryKey: ["agenda", "horarios-livres", filter],
    enabled: filter !== null,
    queryFn: async () => {
      const qs = new URLSearchParams({
        event_type_id: filter!.event_type_id,
        de: filter!.de,
        ate: filter!.ate,
      });
      if (filter!.owner_user_id) qs.set("owner_user_id", filter!.owner_user_id);
      if (filter!.duracao_minutos) qs.set("duracao_minutos", String(filter!.duracao_minutos));
      try {
        const r = await apiClient.get<{ data: HorariosLivresResposta }>(
          `/api/v1/agenda/horarios-livres?${qs.toString()}`,
        );
        return (r as unknown as { data: HorariosLivresResposta }).data ?? (r as unknown as HorariosLivresResposta);
      } catch (err) {
        showApiError(err);
        throw err;
      }
    },
  });
}
