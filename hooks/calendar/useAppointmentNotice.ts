"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { AppointmentNoticeScreenState } from "@/lib/calendar/appointment-notice-screen";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import type { MotivoDoTeste } from "@/lib/escalation/test-notice";
import type { NumberGroup } from "@/lib/groups/service";

export const APPOINTMENT_NOTICE_KEY = ["agenda-aviso-de-agendamento"] as const;

export interface AppointmentTestResult {
  enviado: boolean;
  destinoMascarado?: string;
  codigo?: MotivoDoTeste;
  liberaEm?: string;
  grupo: { enviado: boolean; codigo?: MotivoDoTeste; liberaEm?: string } | null;
}

export function useAppointmentNotice() {
  return useQuery({
    queryKey: APPOINTMENT_NOTICE_KEY,
    retry: (attempts, error) => {
      const status = error instanceof ApiError ? error.status : null;
      if (status !== null && status >= 400 && status < 500) return false;
      return attempts < 2;
    },
    retryDelay: (attempt) => 800 * (attempt + 1),
    queryFn: () =>
      apiClient
        .get<{ data: AppointmentNoticeScreenState }>("/api/v1/calendar/notice")
        .then((r) => r.data),
  });
}

export interface SaveAppointmentNoticeInput {
  usa_numero_do_aviso_de_caso: boolean;
  channel_session_id?: string | null;
  telefone?: string | null;
  grupo?: string | null;
  ligado: boolean;
  lembrar_antes?: boolean;
  confirma_contato?: boolean;
}

export function useConnectionGroups(channelSessionId: string | null) {
  return useQuery({
    queryKey: ["agenda-aviso-grupos", channelSessionId],
    enabled: Boolean(channelSessionId),
    retry: false,
    queryFn: () =>
      apiClient
        .get<{ data: NumberGroup[] }>(`/api/v1/channel-sessions/${channelSessionId}/groups`)
        .then((r) => r.data),
  });
}

export function useSaveAppointmentNotice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (entry: SaveAppointmentNoticeInput) =>
      apiClient
        .put<{ data: AppointmentNoticeScreenState }>("/api/v1/calendar/notice", entry)
        .then((r) => r.data),
    onSuccess: (state) => {
      qc.setQueryData(APPOINTMENT_NOTICE_KEY, state);
    },
  });
}

export function useTestAppointmentNotice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiClient
        .post<{ data: AppointmentTestResult }>(
          "/api/v1/calendar/notice/test",
          {},
          { timeoutMs: 45_000 },
        )
        .then((r) => r.data),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: APPOINTMENT_NOTICE_KEY });
    },
  });
}
