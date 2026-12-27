"use client";

import { useQuery } from "@tanstack/react-query";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";

export interface ExternalColumn {
  nome: string;
  tipo: string;
  nulavel: boolean;
  posicao: number;
}

export interface ExternalTable {
  schema: string;
  nome: string;
  tipo: "tabela" | "view" | "outro";
  colunas: ExternalColumn[];
  chavePrimaria: string[];
  estimativaLinhas: number;
}

interface CatalogoResponse {
  data: { tabelas: ExternalTable[] };
}

export const externalCatalogQueryKey = (connectionId: string) =>
  ["external-db", "connections", connectionId, "schemas"] as const;

export function useExternalCatalog(connectionId: string) {
  return useQuery({
    queryKey: externalCatalogQueryKey(connectionId),
    queryFn: async () => {
      try {
        const res = await apiClient.get<CatalogoResponse>(
          `/api/v1/external-db/connections/${connectionId}/schemas`,
        );
        return res.data.tabelas;
      } catch (err) {
        showApiError(err);
        throw err;
      }
    },
  });
}
