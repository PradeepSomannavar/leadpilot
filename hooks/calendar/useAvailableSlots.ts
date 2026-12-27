"use client";

import { useQuery } from "@tanstack/react-query";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";

export interface AvailableSlotsResponse {
  slots: Array<{ inicio: string; fim: string }>;
  fuso_da_regra: string;
  publicou_horarios: boolean;
  fuso_suposto: boolean;
  google_cobertura_parcial?: boolean;
  fontes_defasadas?: Array<{ nome?: string; desde?: string }>;
}

export interface AvailableSlotsFilter {
  event_type_id: string;
  owner_user_id?: string;
  /** ISO-8601. */
  de: string;
  ate: string;
  duracao_minutos?: number;
}

export function useAvailableSlots(filter: AvailableSlotsFilter | null) {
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
      if (filter!.duracao_minutos) qs.set("duration_minutes", String(filter!.duracao_minutos));
      try {
        const r = await apiClient.get<{ data: AvailableSlotsResponse }>(
          `/api/v1/calendar/available-slots?${qs.toString()}`,
        );
        return (r as unknown as { data: AvailableSlotsResponse }).data ?? (r as unknown as AvailableSlotsResponse);
      } catch (err) {
        showApiError(err);
        throw err;
      }
    },
  });
}
