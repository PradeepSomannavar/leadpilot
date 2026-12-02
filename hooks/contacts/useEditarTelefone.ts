"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import type { TipoDeTelefone, WhatsappDoTelefone } from "@/lib/types/contacts";
import { invalidarFichaDoTelefone } from "@/hooks/contacts/invalidarFichaDoTelefone";

export interface EditarTelefoneInput {
  type?: TipoDeTelefone;
  whatsapp?: WhatsappDoTelefone;
  label?: string | null;
}

export function useEditarTelefone(contactId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ phoneId, ...patch }: EditarTelefoneInput & { phoneId: string }) =>
      apiClient.patch<{ data: unknown }>(`/api/v1/contacts/${contactId}/phones/${phoneId}`, patch),
    onSuccess: () => invalidarFichaDoTelefone(qc, contactId),
  });
}
