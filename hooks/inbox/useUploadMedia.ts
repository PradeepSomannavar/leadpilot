"use client";
import { useMutation } from "@tanstack/react-query";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { ApiError, type ApiErrorBody } from "@/lib/api/types";

export interface UploadedMedia {
  storage_path: string;
  /**
   * O nome como a pessoa escolheu o arquivo (#4457) — o caminho no bucket é
   * `out-<uuid>.<ext>`.
   */
  media_filename?: string | null;
  media_mime: string;
  media_size_bytes: number;
  kind: "image" | "video" | "audio" | "document";
}

/** Onde o arquivo VAI SUBIR — e é aqui que o caminho se decide, não no render. */
export type DestinoDoUpload = "mensagem" | "nota";

export function useUploadMedia() {
  return useMutation({
    mutationFn: async (args: {
      conversationId: string;
      file: File | Blob;
      filename?: string;
      destino?: DestinoDoUpload;
      /** Gravação do composer: o servidor converte para opus (F2, o AAC do iPhone). */
      notaDeVoz?: boolean;
    }) => {
      const form = new FormData();
      form.append("file", args.file, args.filename ?? (args.file instanceof File ? args.file.name : "audio"));
      if (args.notaDeVoz) form.append("nota_de_voz", "1");
      const rota = args.destino === "nota" ? "notes/media" : "media";
      const res = await fetch(`/api/v1/conversations/${args.conversationId}/${rota}`, {
        method: "POST",
        body: form,
      });
      const json = (await res.json()) as Partial<ApiErrorBody> & { data?: UploadedMedia };
      if (!res.ok || !json.data) {
        const e = json.error;
        throw new ApiError(res.status, e?.code ?? "upload_failed", e?.details, e?.request_id ?? "", e?.message);
      }
      return json.data;
    },
    onError: (err) => showApiError(err),
  });
}
