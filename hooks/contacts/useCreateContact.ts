"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import type { CreateContactResult } from "@/app/api/v1/contacts/_handler";
import type { ContactCreate } from "@/lib/schemas/contacts";

/** ⚠️ O ENVELOPE TEM DOIS ANDARES, E O DE DENTRO NÃO É O CONTATO. */
export function useCreateContact(leadId?: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: ContactCreate) =>
      apiClient.post<{ data: CreateContactResult; meta?: { action?: string } }>(
        leadId ? `/api/v1/leads/${leadId}/contact` : "/api/v1/contacts",
        input,
      ),
    onError: showApiError,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["contacts"] });
      if (leadId) qc.invalidateQueries({ queryKey: ["leads"] });
    },
  });
}
