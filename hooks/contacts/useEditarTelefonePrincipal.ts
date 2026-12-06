"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import type { PhoneType, PhoneWhatsApp } from "@/lib/types/contacts";
import { invalidarFichaDoTelefone } from "@/hooks/contacts/invalidarFichaDoTelefone";

export function useEditarTelefonePrincipal(contactId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (patch: { phone_type?: PhoneType; phone_whatsapp?: PhoneWhatsApp }) =>
      apiClient.patch<{ data: unknown }>(`/api/v1/contacts/${contactId}`, patch),
    onSuccess: () => invalidarFichaDoTelefone(qc, contactId),
  });
}
