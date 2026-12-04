"use client";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import type { RoteiroDoContato } from "@/lib/followup/roteiros-do-contato";

export function useRoteirosDoContato(contactId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["contact", contactId, "roteiros"],
    enabled: Boolean(contactId) && enabled,
    retry: false,
    queryFn: async () => {
      const r = await apiClient.get<{ data: RoteiroDoContato[] }>(`/api/v1/contacts/${contactId}/roteiros`);
      return r.data;
    },
  });
}
