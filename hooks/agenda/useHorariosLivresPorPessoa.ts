"use client";

import { useQueries } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";

import type { HorariosLivresFiltro, HorariosLivresResposta } from "./useHorariosLivres";

export function useHorariosLivresPorPessoa(
  typeId: string | null,
  personIds: string[],
  slice: { de: string; ate: string },
): Record<
  string,
  { slots: HorariosLivresResposta["slots"] | null; falhou: boolean; publicou: boolean }
> {
  const results = useQueries({
    queries: personIds.map((personId) => {
      const filter: HorariosLivresFiltro | null = typeId
        ? { event_type_id: typeId, owner_user_id: personId, de: slice.de, ate: slice.ate }
        : null;
      return {
        queryKey: ["agenda", "horarios-livres", filter],
        enabled: filter !== null,
        retry: false,
        queryFn: async () => {
          const qs = new URLSearchParams({
            event_type_id: filter!.event_type_id,
            owner_user_id: personId,
            de: filter!.de,
            ate: filter!.ate,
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

  const byPerson: Record<
    string,
    { slots: HorariosLivresResposta["slots"] | null; falhou: boolean; publicou: boolean }
  > = {};
  personIds.forEach((id, i) => {
    const r = results[i];
    byPerson[id] = {
      slots: r?.data?.slots ?? null,
      falhou: r?.isError ?? false,
      publicou: r?.data?.publicou_horarios ?? true,
    };
  });
  return byPerson;
}
