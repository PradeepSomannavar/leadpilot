"use client";

import { useQuery } from "@tanstack/react-query";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";
import type { Fonte } from "@/lib/external-db/fontes";
import type { ModoDeFontes } from "@/lib/external-db/types";

export interface FontesDaConexao {
  source_mode: ModoDeFontes;
  sources: Fonte[];
}

interface SourcesResponse {
  data: FontesDaConexao;
}

export const fontesQueryKey = (connectionId: string) =>
  ["external-db", "connections", connectionId, "sources"] as const;

export function useFontesDaConexao(connectionId: string) {
  return useQuery({
    queryKey: fontesQueryKey(connectionId),
    queryFn: async () => {
      try {
        const res = await apiClient.get<SourcesResponse>(`/api/v1/external-db/connections/${connectionId}/sources`);
        return res.data;
      } catch (err) {
        showApiError(err);
        throw err;
      }
    },
  });
}

export async function salvarFontes(connectionId: string, body: FontesDaConexao): Promise<FontesDaConexao> {
  const res = await apiClient.put<SourcesResponse>(`/api/v1/external-db/connections/${connectionId}/sources`, {
    source_mode: body.source_mode,
    sources: body.sources,
  });
  return res.data;
}
