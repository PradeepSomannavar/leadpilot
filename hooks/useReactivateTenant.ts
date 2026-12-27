"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiClient } from "@/lib/api/client";
import { useT } from "@/hooks/i18n/useT";
import { notifyIfUnchanged, type TransitionResult } from "@/hooks/notifyIfNadaChanged";

export interface ReactivateTenantPayload {
  id: string;
  reason: string;
}

export function useReactivateTenant() {
  const t = useT();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, reason }: ReactivateTenantPayload) =>
      apiClient.post<TransitionResult>(`/api/v1/admin/tenants/${id}/reactivate`, { reason }),
    onSuccess: (response, variables) => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "tenant", variables.id] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "tenants"] });
      if (!notifyIfUnchanged(response, t)) toast.success(t("Tenant reactivated successfully"));
    },
    onError: (err: Error) => {
      toast.error(t("Error reactivating tenant"), { description: err.message });
    },
  });
}
