"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";
import type { CarteiraDaTela } from "@/lib/carteira/tela";

/** Corpo de `GET /api/v1/contacts/[id]/carteira`. */
export interface CarteiraDoContatoNaTela extends CarteiraDaTela {
  contact_id: string;
}

/** Lê a carteira do contato para a TELA (#2591 — cartão da ficha e faixa do chat). */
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

/** Põe/tira o cliente na carteira de um vendedor (`PATCH /contacts/[id]/carteira`). */
export function useDefinirCarteira(contactId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (donoUserId: string | null) =>
      apiClient.patch<{ data: { carteira_user_id: string | null } }>(
        `/api/v1/contacts/${contactId}/carteira`,
        { dono_user_id: donoUserId, origem: "manual" },
      ),
    onError: showApiError,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["carteira-do-contato", contactId] });
      void qc.invalidateQueries({ queryKey: ["contact", contactId] });
    },
  });
}
