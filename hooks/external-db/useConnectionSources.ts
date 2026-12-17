"use client";

import { useQuery } from "@tanstack/react-query";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";
import type { Source } from "@/lib/external-db/sources";
import type { SourceMode } from "@/lib/external-db/types";

export interface ConnectionSources {
  source_mode: SourceMode;
  sources: Source[];
}

interface SourcesResponse {
  data: ConnectionSources;
}

export const sourcesQueryKey = (connectionId: string) =>
  ["external-db", "connections", connectionId, "sources"] as const;

export function useConnectionSources(connectionId: string) {
  return useQuery({
    queryKey: sourcesQueryKey(connectionId),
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

export async function saveSources(connectionId: string, body: ConnectionSources): Promise<ConnectionSources> {
  const res = await apiClient.put<SourcesResponse>(`/api/v1/external-db/connections/${connectionId}/sources`, {
    source_mode: body.source_mode,
    sources: body.sources,
  });
  return res.data;
}
