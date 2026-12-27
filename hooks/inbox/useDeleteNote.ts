"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";

export function useDeleteNote(conversationId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (noteId: string) =>
      apiClient.delete(`/api/v1/conversations/${conversationId}/notes/${noteId}`),
    onError: showApiError,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notes", conversationId] }),
  });
}
