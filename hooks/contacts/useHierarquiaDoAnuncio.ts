"use client";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";

interface AdHierarchy {
  ad_name: string | null;
  adset_name: string | null;
  campaign_name: string | null;
}

export function useHierarquiaDoAnuncio(contactId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["contact", contactId, "hierarquia-do-anuncio"],
    enabled: Boolean(contactId) && enabled,
    staleTime: 5 * 60 * 1000,
    retry: false,
    queryFn: async () => {
      const r = await apiClient.get<{ data: AdHierarchy }>(
        `/api/v1/contacts/${contactId}/hierarquia-do-anuncio`,
      );
      return r.data;
    },
  });
}
