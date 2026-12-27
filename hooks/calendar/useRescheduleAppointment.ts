"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";

export function useRescheduleAppointment() {
  const t = useT();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (entry: {
      id: string;
      revision?: number;
      starts_at: string;
      guest_email?: string;
      team_guest_user_ids?: string[];
      duration_minutes?: number;
    }) => apiClient.patch<{ data: { id: string } }>("/api/v1/calendar/appointments", entry),
    onSuccess: () => {
      toast.success(t("Appointment rescheduled."));
      void qc.invalidateQueries({ queryKey: ["agenda"] });
    },
    onError: (err) => showApiError(err),
  });
}

export function useCancelAppointment() {
  const t = useT();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (entry: { id: string; revision?: number; reason: string }) =>
      apiClient.delete<{ data: { id: string } }>("/api/v1/calendar/appointments", entry),
    onSuccess: () => {
      toast.success(t("Appointment canceled."));
      void qc.invalidateQueries({ queryKey: ["agenda"] });
    },
    onError: (err) => showApiError(err),
  });
}

export function useRecordOutcome() {
  const t = useT();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (entry: {
      id: string;
      revision?: number;
      status: "confirmed" | "completed" | "no_show";
    }) => apiClient.patch<{ data: { id: string } }>("/api/v1/calendar/appointments", entry),
    onSuccess: (_data, entry) => {
      toast.success(
        entry.status === "confirmed"
          ? t("Time confirmed.")
          : entry.status === "completed"
            ? t("Marked as completed.")
            : t("Marked as no-show — the time slot becomes free again."),
      );
      void qc.invalidateQueries({ queryKey: ["agenda"] });
    },
    onError: (err) => showApiError(err),
  });
}
