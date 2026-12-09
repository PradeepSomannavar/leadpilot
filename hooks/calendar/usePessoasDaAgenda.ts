"use client";

import { useQuery } from "@tanstack/react-query";

import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { ROTA_DA_LISTA_DE_PESSOAS, peopleListFailureReason } from "@/lib/calendar/lista-de-pessoas";
import { teamTracks } from "@/lib/calendar/tipos";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { translate } from "@/lib/i18n/dicionario";
import { currentLanguage } from "@/lib/i18n/IdiomaProvider";

import { ownerLabel } from "@/lib/calendar/identidade-do-responsavel";

import type { Person } from "@/components/calendar/tipos";

interface MemberDto {
  user_id: string;
  role: string;
  full_name: string | null;
  display_label?: string;
  revoked_at?: string | null;
}

export function useCalendarPeople() {
  return useQuery({
    queryKey: ["agenda", "pessoas"],
    queryFn: async (): Promise<Person[]> => {
      try {
        const r = await apiClient.get<{ data: MemberDto[] }>(ROTA_DA_LISTA_DE_PESSOAS);
        const list =
          (r as unknown as { data?: MemberDto[] }).data ?? (r as unknown as MemberDto[]);
        const active = (list ?? []).filter((m) => !m.revoked_at);
        const trails = teamTracks(active.map((m) => m.user_id));
        return active.map((m) => ({
          id: m.user_id,
          nome: ownerLabel(m.user_id, m.display_label, m.full_name,
            (text) => translate(text, currentLanguage())),
          trilha: trails.get(m.user_id) ?? 1,
        }));
      } catch (err) {
        if (err instanceof ApiError && (err.status === 403 || err.status === 401)) {
          toast.warning(translate(peopleListFailureReason(err.status), currentLanguage()));
        } else {
          showApiError(err);
        }
        throw err;
      }
    },
  });
}
