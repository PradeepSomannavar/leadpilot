"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";
import type { PortfolioView } from "@/lib/portfolio/screen";

export interface DisplayContactPortfolio extends PortfolioView {
  contact_id: string;
}

export function useContactPortfolio(contactId: string, enabled = true) {
  return useQuery({
    queryKey: ["carteira-do-contato", contactId],
    enabled: enabled && !!contactId,
    staleTime: 30_000,
    queryFn: async () =>
      (await apiClient.get<{ data: DisplayContactPortfolio }>(
        `/api/v1/contacts/${contactId}/portfolio`,
      )).data,
  });
}

export function useSetPortfolio(contactId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ownerUserId: string | null) =>
      apiClient.patch<{ data: { carteira_user_id: string | null } }>(
        `/api/v1/contacts/${contactId}/portfolio`,
        { dono_user_id: ownerUserId, origem: "manual" },
      ),
    onError: showApiError,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["carteira-do-contato", contactId] });
      void qc.invalidateQueries({ queryKey: ["contact", contactId] });
    },
  });
}
