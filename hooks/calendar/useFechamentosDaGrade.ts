"use client";

import { useQuery } from "@tanstack/react-query";

import type { ScheduleClosure } from "@/lib/calendar/fechamentos-na-grade";
import { localDayISO } from "@/lib/calendar/time-zone";
import { apiClient } from "@/lib/api/client";

const DAY_MS = 86_400_000;

interface ListedException {
  id: string;
  user_id: string;
  is_unavailable: boolean;
  reason: string | null;
  comeca?: string;
  termina?: string;
}

export function useCalendarGridClosures(slice: { de: string; ate: string }, timezone: string) {
  const from = localDayISO(new Date(new Date(slice.de).getTime() - DAY_MS), timezone);
  const until = localDayISO(new Date(new Date(slice.ate).getTime() + DAY_MS), timezone);
  return useQuery({
    queryKey: ["agenda", "excecoes", "grade", from, until],
    queryFn: async (): Promise<ScheduleClosure[]> => {
      const qs = new URLSearchParams({ de: from, ate: until });
      const r = await apiClient.get<{ data: ListedException[] }>(
        `/api/v1/calendar/exceptions?${qs.toString()}`,
      );
      const list =
        (r as unknown as { data?: ListedException[] }).data ??
        (r as unknown as ListedException[]);
      return (list ?? []).flatMap((e) =>
        e.is_unavailable && e.comeca && e.termina
          ? [
              {
                id: e.id,
                responsavelId: e.user_id,
                comeca: e.comeca,
                termina: e.termina,
                motivo: e.reason,
              },
            ]
          : [],
      );
    },
  });
}
