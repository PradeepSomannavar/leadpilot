"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";

export interface NovoAgendamento {
  event_type_id: string;
  starts_at: string;
  duration_minutes?: number;
  owner_user_id?: string;
  contact_id?: string;
  conversation_id?: string;
  title?: string;
  notes?: string;
  description?: string;
  location_details?: string;
  guest_email?: string;
  team_guest_user_ids?: string[];
}

export function useMarcarAgendamento() {
  const t = useT();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (newValue: NovoAgendamento) => {
      return apiClient.post<{ data: { id: string } }>("/api/v1/agenda/agendamentos", newValue);
    },
    onSuccess: () => {
      toast.success(t("Appointment created."));
      void qc.invalidateQueries({ queryKey: ["agenda"] });
    },
    onError: (err) => showApiError(err),
  });
}
