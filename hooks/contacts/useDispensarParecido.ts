"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";

export function useDismissSimilarContact() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (contactIds: [string, string]) =>
      apiClient.post<{ data: { candidates: string[]; criada: boolean } }>(
        "/api/v1/contacts/duplicates/dismiss",
        { contact_ids: contactIds },
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["contacts", "duplicates"] });
    },
  });
}
