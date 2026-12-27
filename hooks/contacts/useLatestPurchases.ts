"use client";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import type { ContactPurchase } from "@/lib/leads/contact-purchases";

export function useRecentPurchases(contactId: string | null) {
  return useQuery({
    queryKey: ["ultimas-compras", contactId],
    enabled: Boolean(contactId),
    staleTime: 30_000,
    queryFn: async (): Promise<ContactPurchase[]> => {
      const res = await apiClient.get<{ data: { compras: ContactPurchase[] } }>(
        `/api/v1/contacts/${contactId}/purchases`,
      );
      return res.data.compras ?? [];
    },
  });
}
