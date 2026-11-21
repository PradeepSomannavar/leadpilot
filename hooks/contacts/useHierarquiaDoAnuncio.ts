"use client";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";

/** O nome da campanha, do conjunto e do anúncio — pedido À PARTE do contato. */
interface HierarquiaDoAnuncio {
  ad_name: string | null;
  adset_name: string | null;
  campaign_name: string | null;
}

export function useHierarquiaDoAnuncio(contactId: string, habilitado: boolean) {
  return useQuery({
    queryKey: ["contact", contactId, "hierarquia-do-anuncio"],
    enabled: Boolean(contactId) && habilitado,
    // O outro lado já guarda por sete dias. Repetir o pedido a cada foco de
    // janela gastaria round-trip para receber a mesma linha do cache.
    staleTime: 5 * 60 * 1000,
    retry: false,
    queryFn: async () => {
      const r = await apiClient.get<{ data: HierarquiaDoAnuncio }>(
        `/api/v1/contacts/${contactId}/hierarquia-do-anuncio`,
      );
      return r.data;
    },
  });
}
