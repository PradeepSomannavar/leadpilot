"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import type { PhoneType, PhoneWhatsApp } from "@/lib/types/contacts";
import { invalidatePhoneRecord } from "@/hooks/contacts/invalidarFichaDoTelefone";

export interface EditPhoneInput {
  type?: PhoneType;
  whatsapp?: PhoneWhatsApp;
  label?: string | null;
}

export function useEditPhone(contactId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ phoneId, ...patch }: EditPhoneInput & { phoneId: string }) =>
      apiClient.patch<{ data: unknown }>(`/api/v1/contacts/${contactId}/phones/${phoneId}`, patch),
    onSuccess: () => invalidatePhoneRecord(qc, contactId),
  });
}
