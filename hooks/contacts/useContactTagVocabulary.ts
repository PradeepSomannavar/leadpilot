"use client";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";

export function useContactTagVocabulary(orgId: string | null, search = "") {
  return useQuery({
    queryKey: ["contact-tag-vocabulary", orgId, search],
    enabled: !!orgId,
    staleTime: 5 * 60_000,
    queryFn: async ({ signal }): Promise<string[]> => {
      const res = search
        ? await apiClient.get<{ data: string[] }>("/api/v1/contact-tags?busca="+encodeURIComponent(search), { signal })
        : await apiClient.get<{ data: string[] }>("/api/v1/contact-tags");
      return res.data;
    },
  });
}
