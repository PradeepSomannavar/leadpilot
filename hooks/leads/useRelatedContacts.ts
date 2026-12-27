"use client";
import { useQuery } from "@tanstack/react-query";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";
import type { RelatedContact } from "@/app/api/v1/leads/[id]/contatos-relacionados/route";

interface RelatedContactsResponse {
  data: RelatedContact[];
}

export function relatedContactsKey(leadId: string | null) {
  return ["contatos-relacionados", leadId] as const;
}

export function useRelatedContacts(leadId: string | null) {
  return useQuery({
    queryKey: relatedContactsKey(leadId),
    enabled: !!leadId,
    queryFn: async () => {
      try {
        return await apiClient.get<RelatedContactsResponse>(
          `/api/v1/leads/${leadId}/contatos-relacionados`,
        );
      } catch (err) {
        showApiError(err);
        throw err;
      }
    },
  });
}
