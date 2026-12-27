"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import type { Note } from "@/lib/types/messaging";

export interface NoteAttachment {
  storage_path: string;
  media_mime: string;
  media_size_bytes: number;
}

interface CreateNoteArgs {
  conversation_id: string;
  body: string;
  anexo?: NoteAttachment;
}

export function useCreateNote() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: async ({ conversation_id, body, anexo: attachment }: CreateNoteArgs) =>
      apiClient.post<{ data: Note }>(`/api/v1/conversations/${conversation_id}/notes`, {
        body,
        ...(attachment ? { anexo: attachment } : {}),
      }),
    onSuccess: (_res, args) => {
      qc.invalidateQueries({ queryKey: ["notes", args.conversation_id] });
    },
    onError: showApiError,
  });
}
