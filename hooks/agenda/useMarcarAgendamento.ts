"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";

export interface NovoAgendamento {
  event_type_id: string;
  /** ISO-8601 com offset. */
  starts_at: string;
  /** A duração escolhida na tela, em minutos — ausente, a do serviço (#3709). */
  duration_minutes?: number;
  owner_user_id?: string;
  contact_id?: string;
  conversation_id?: string;
  title?: string;
  notes?: string;
  /** Observação visível no calendário (`description` do evento). */
  description?: string;
  /** Endereço/local deste compromisso. Vazio grava sem local. */
  location_details?: string;
  /**
   * Convidado externo. O e-mail da ficha do cliente já entra no convite do
   * Google quando existe. Vazio ou ausente não convida outra pessoa.
   */
  guest_email?: string;
  /** Convidados da EQUIPE (#4006) — ids de membros desta organização. */
  team_guest_user_ids?: string[];
}

/** Marca de verdade — `POST /api/v1/agenda/agendamentos`. */
export function useMarcarAgendamento() {
  const t = useT();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (novo: NovoAgendamento) => {
      return apiClient.post<{ data: { id: string } }>("/api/v1/agenda/agendamentos", novo);
    },
    onSuccess: () => {
      // Sem exclamação e sem emoji — anti-pattern declarado do design system.
      toast.success(t("Appointment created."));
      void qc.invalidateQueries({ queryKey: ["agenda"] });
    },
    onError: (err) => showApiError(err),
  });
}
