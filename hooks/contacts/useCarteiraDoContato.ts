"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";
import type { CarteiraDaTela } from "@/lib/carteira/tela";

export interface CarteiraDoContatoNaTela extends CarteiraDaTela {
  contact_id: string;
}

export function useCarteiraDoContato(contactId: string, enabled = true) {
  return useQuery({
    queryKey: ["carteira-do-contato", contactId],
    enabled: enabled && !!contactId,
    staleTime: 30_000,
    queryFn: async () =>
      (await apiClient.get<{ data: CarteiraDoContatoNaTela }>(
        `/api/v1/contacts/${contactId}/carteira`,
      )).data,
  });
}

export function useDefinirCarteira(contactId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ownerUserId: string | null) =>
      apiClient.patch<{ data: { carteira_user_id: string | null } }>(
        `/api/v1/contacts/${contactId}/carteira`,
        { dono_user_id: ownerUserId, origem: "manual" },
      ),
    onError: showApiError,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["carteira-do-contato", contactId] });
      void qc.invalidateQueries({ queryKey: ["contact", contactId] });
    },
  });
}
