"use client";
import { useQuery } from "@tanstack/react-query";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";
import type { NumerosDoNegocio } from "@/app/api/v1/leads/[id]/conversas-e-ligacoes/route";

interface Response {
  data: NumerosDoNegocio;
}

export function chaveDasConversasDosNumeros(leadId: string | null) {
  return ["conversas-dos-numeros", leadId] as const;
}

export function useConversasDosNumeros(leadId: string | null) {
  return useQuery({
    queryKey: chaveDasConversasDosNumeros(leadId),
    enabled: !!leadId,
    queryFn: async () => {
      try {
        return await apiClient.get<Response>(`/api/v1/leads/${leadId}/conversas-e-ligacoes`);
      } catch (err) {
        showApiError(err);
        throw err;
      }
    },
  });
}
