"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";

/** Remarca e cancela de verdade — `PATCH` e `DELETE /api/v1/agenda/agendamentos`. */
export function useRemarcarAgendamento() {
  const t = useT();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (entrada: {
      id: string;
      revision?: number;
      starts_at: string;
      guest_email?: string;
      /**
       * Só vai quando a lista foi EDITADA (#4006): ausente não mexe, e um `[]`
       * mandado por omissão desconvidaria a equipe a cada remarcação.
       */
      team_guest_user_ids?: string[];
      /**
       * A duração do bloco, em minutos (#4450). Vai quando a pessoa mudou o
       * tempo na remarcação;
       */
      duration_minutes?: number;
    }) => apiClient.patch<{ data: { id: string } }>("/api/v1/agenda/agendamentos", entrada),
    onSuccess: () => {
      toast.success(t("Appointment rescheduled."));
      void qc.invalidateQueries({ queryKey: ["agenda"] });
    },
    onError: (err) => showApiError(err),
  });
}

export function useCancelarAgendamento() {
  const t = useT();
  const qc = useQueryClient();
  return useMutation({
    // O `reason` é obrigatório na rota (mínimo 3 caracteres) e não é burocracia:
    // é o que a equipe lê ao ver o horário vago. A tela pede antes de chamar.
    mutationFn: async (entrada: { id: string; revision?: number; reason: string }) =>
      apiClient.delete<{ data: { id: string } }>("/api/v1/agenda/agendamentos", entrada),
    onSuccess: () => {
      toast.success(t("Appointment canceled."));
      void qc.invalidateQueries({ queryKey: ["agenda"] });
    },
    onError: (err) => showApiError(err),
  });
}

/** Registra o DESFECHO — `PATCH /api/v1/agenda/agendamentos` com `status`. */
export function useRegistrarDesfecho() {
  const t = useT();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (entrada: {
      id: string;
      revision?: number;
      status: "confirmed" | "completed" | "no_show";
    }) => apiClient.patch<{ data: { id: string } }>("/api/v1/agenda/agendamentos", entrada),
    onSuccess: (_dados, entrada) => {
      toast.success(
        entrada.status === "confirmed"
          ? t("Time confirmed.")
          : entrada.status === "completed"
            ? t("Marked as completed.")
            : t("Marked as no-show — the time slot becomes free again."),
      );
      void qc.invalidateQueries({ queryKey: ["agenda"] });
    },
    onError: (err) => showApiError(err),
  });
}
