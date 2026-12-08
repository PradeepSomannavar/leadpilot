"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import { invalidatePhoneRecord } from "@/hooks/contacts/invalidarFichaDoTelefone";

export function useRemovePhone(contactId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (phoneId: string) =>
      apiClient.delete<{ data: unknown }>(`/api/v1/contacts/${contactId}/phones/${phoneId}`),
    onSuccess: () => invalidatePhoneRecord(qc, contactId),
  });
}
