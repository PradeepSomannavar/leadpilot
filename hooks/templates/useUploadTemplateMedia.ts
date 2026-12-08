"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { ApiError, type ApiErrorBody } from "@/lib/api/types";
import type { TemplateMedia } from "@/lib/templates/midias";

export function useUploadTemplateMedia() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: {
      templateId: string;
      file: File;
      midiasEsperadas?: readonly TemplateMedia[];
      substituirAudio?: string;
    }): Promise<TemplateMedia[]> => {
      const form = new FormData();
      form.append("file", args.file, args.file.name);
      if (args.midiasEsperadas !== undefined) {
        form.append("midias_esperadas", JSON.stringify(args.midiasEsperadas));
      }
      if (args.substituirAudio !== undefined) form.append("substituir_audio", args.substituirAudio);
      const res = await fetch(`/api/v1/message-templates/${args.templateId}/midias`, {
        method: "POST",
        body: form,
      });
      const json = (await res.json()) as Partial<ApiErrorBody> & { data?: { midias: TemplateMedia[] } };
      if (!res.ok || !json.data) {
        const e = json.error;
        throw new ApiError(
          res.status,
          e?.code ?? "upload_failed",
          e?.details,
          e?.request_id ?? "",
          e?.message,
        );
      }
      return json.data.midias ?? [];
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["message-templates"] }),
    onError: (err) => showApiError(err),
  });
}
