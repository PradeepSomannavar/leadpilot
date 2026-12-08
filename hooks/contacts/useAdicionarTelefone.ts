"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import type { PhoneType, PhoneWhatsApp } from "@/lib/types/contacts";
import { invalidatePhoneRecord } from "@/hooks/contacts/invalidarFichaDoTelefone";

export interface AddPhoneInput {
  phone_number: string;
  type?: PhoneType;
  whatsapp?: PhoneWhatsApp;
  label?: string;
}

export interface AddPhoneResult {
  became_primary?: boolean;
  id?: string;
}

export function useAddPhone(contactId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: AddPhoneInput) =>
      apiClient.post<{ data: AddPhoneResult }>(
        `/api/v1/contacts/${contactId}/phones`,
        input,
      ),
    onSuccess: () => invalidatePhoneRecord(qc, contactId),
  });
}
