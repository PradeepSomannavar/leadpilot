"use client";

import { useQueries } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";

import type { HorariosLivresFiltro, HorariosLivresResposta } from "./useHorariosLivres";

/** Os horários livres de CADA profissional, para o quadro (#4186). */
export function useHorariosLivresPorPessoa(
  tipoId: string | null,
  pessoaIds: string[],
  recorte: { de: string; ate: string },
): Record<
  string,
  { slots: HorariosLivresResposta["slots"] | null; falhou: boolean; publicou: boolean }
> {
  const resultados = useQueries({
    queries: pessoaIds.map((pessoaId) => {
      const filtro: HorariosLivresFiltro | null = tipoId
        ? { event_type_id: tipoId, owner_user_id: pessoaId, de: recorte.de, ate: recorte.ate }
        : null;
      return {
        queryKey: ["agenda", "horarios-livres", filtro],
        enabled: filtro !== null,
        retry: false,
        queryFn: async () => {
          const qs = new URLSearchParams({
            event_type_id: filtro!.event_type_id,
            owner_user_id: pessoaId,
            de: filtro!.de,
            ate: filtro!.ate,
          });
          const r = await apiClient.get<{ data: HorariosLivresResposta }>(
            `/api/v1/agenda/horarios-livres?${qs.toString()}`,
          );
          return (
            (r as unknown as { data: HorariosLivresResposta }).data ??
            (r as unknown as HorariosLivresResposta)
          );
        },
      };
    }),
  });

  const porPessoa: Record<
    string,
    { slots: HorariosLivresResposta["slots"] | null; falhou: boolean; publicou: boolean }
  > = {};
  pessoaIds.forEach((id, i) => {
    const r = resultados[i];
    porPessoa[id] = {
      slots: r?.data?.slots ?? null,
      falhou: r?.isError ?? false,
      publicou: r?.data?.publicou_horarios ?? true,
    };
  });
  return porPessoa;
}
