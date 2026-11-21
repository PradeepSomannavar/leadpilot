"use client";

import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";

import type { TabelaExterna } from "./useCatalogoExterno";

interface CatalogoCompletoResponse {
  data: { tabelas: TabelaExterna[] };
}

export const catalogoCompletoQueryKey = (connectionId: string) =>
  ["external-db", "connections", connectionId, "catalog"] as const;

/**
 * O catálogo COMPLETO do banco de origem (só o admin pode; a chamada vai AO VIVO
 * ao banco do cliente).
 */
export function useCatalogoCompleto(connectionId: string, opts: { enabled: boolean }) {
  return useQuery({
    queryKey: catalogoCompletoQueryKey(connectionId),
    enabled: opts.enabled,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const res = await apiClient.get<CatalogoCompletoResponse>(
        `/api/v1/external-db/connections/${connectionId}/catalog`,
      );
      return res.data.tabelas;
    },
  });
}
