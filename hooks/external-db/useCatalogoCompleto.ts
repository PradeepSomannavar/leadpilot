"use client";

import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";

import type { ExternalTable } from "./useCatalogoExterno";

interface CompleteCatalogResponse {
  data: { tabelas: ExternalTable[] };
}

export const fullCatalogQueryKey = (connectionId: string) =>
  ["external-db", "connections", connectionId, "catalog"] as const;

export function useFullCatalog(connectionId: string, opts: { enabled: boolean }) {
  return useQuery({
    queryKey: fullCatalogQueryKey(connectionId),
    enabled: opts.enabled,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const res = await apiClient.get<CompleteCatalogResponse>(
        `/api/v1/external-db/connections/${connectionId}/catalog`,
      );
      return res.data.tabelas;
    },
  });
}
