"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import type { PhoneType, PhoneWhatsApp } from "@/lib/types/contacts";
import { invalidarFichaDoTelefone } from "@/hooks/contacts/invalidarFichaDoTelefone";

export interface AdicionarTelefoneInput {
  phone_number: string;
  type?: PhoneType;
  whatsapp?: PhoneWhatsApp;
  label?: string;
}

export interface ResultadoAdicionarTelefone {
  became_primary?: boolean;
  id?: string;
}

export function useAdicionarTelefone(contactId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: AdicionarTelefoneInput) =>
      apiClient.post<{ data: ResultadoAdicionarTelefone }>(
        `/api/v1/contacts/${contactId}/phones`,
        input,
      ),
    onSuccess: () => invalidarFichaDoTelefone(qc, contactId),
  });
}
