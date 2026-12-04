"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";

export function useEscolherNegocioDoRoteiro(contactId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { enrollmentId: string; leadId: string }) => {
      const r = await apiClient.post<{ data: { lead_id: string } }>(
        `/api/v1/contacts/${contactId}/roteiros/${args.enrollmentId}/negocio`,
        { lead_id: args.leadId },
      );
      return r.data;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["contact", contactId, "roteiros"] });
    },
    onError: showApiError,
  });
}
