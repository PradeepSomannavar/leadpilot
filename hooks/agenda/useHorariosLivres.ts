"use client";

import { useQuery } from "@tanstack/react-query";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";

/**
 * O que `/api/v1/agenda/horarios-livres` devolve — e três dos cinco campos
 * existem para a tela poder ser HONESTA em vez de só correta.
 */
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
  /** A duração ESCOLHIDA na marcação, em minutos (#3709) — ausente, a do tipo. */
  duracao_minutos?: number;
}

/**
 * `enabled` desligado enquanto não houver tipo de agendamento: sem ele a rota
 * responde 422, e um 422 previsível não deve virar toast de erro na cara de …
 */
export function useHorariosLivres(filtro: HorariosLivresFiltro | null) {
  return useQuery({
    queryKey: ["agenda", "horarios-livres", filtro],
    enabled: filtro !== null,
    queryFn: async () => {
      const qs = new URLSearchParams({
        event_type_id: filtro!.event_type_id,
        de: filtro!.de,
        ate: filtro!.ate,
      });
      if (filtro!.owner_user_id) qs.set("owner_user_id", filtro!.owner_user_id);
      if (filtro!.duracao_minutos) qs.set("duracao_minutos", String(filtro!.duracao_minutos));
      try {
        const r = await apiClient.get<{ data: HorariosLivresResposta }>(
          `/api/v1/agenda/horarios-livres?${qs.toString()}`,
        );
        // `ok()` embrulha em `data` — desembrulhar aqui evita que cada tela
        // repita o caminho e erre em uma delas.
        return (r as unknown as { data: HorariosLivresResposta }).data ?? (r as unknown as HorariosLivresResposta);
      } catch (err) {
        showApiError(err);
        throw err;
      }
    },
  });
}
