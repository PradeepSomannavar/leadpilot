"use client";

import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";

import type { TabelaExterna } from "./useCatalogoExterno";

interface CompleteCatalogResponse {
  data: { tabelas: TabelaExterna[] };
}

export const catalogoCompletoQueryKey = (connectionId: string) =>
  ["external-db", "connections", connectionId, "catalog"] as const;

export function useCatalogoCompleto(connectionId: string, opts: { enabled: boolean }) {
  return useQuery({
    queryKey: catalogoCompletoQueryKey(connectionId),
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
