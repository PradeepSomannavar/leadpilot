/** useSyncPhoneContacts — POST /api/v1/contacts/import/agenda (#2736). */
import { ApiError } from "@/lib/api/types";
import type { ApiErrorBody } from "@/lib/api/types";
import { randomId } from "@/lib/random-id";
import { useMutation, useQueryClient } from "@tanstack/react-query";

export interface AddressBookSummary {
  lidos: number;
  importados: number;
  ja_existentes: number;
  ignorados: number;
  erros: number;
  truncado: boolean;
  proximo_offset: number | null;
}

export interface SyncRequest {
  channelSessionId: string;
  offset?: number;
}

export function useSyncPhoneContacts() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ channelSessionId, offset }: SyncRequest): Promise<AddressBookSummary> => {
      const res = await fetch("/api/v1/contacts/import/agenda", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": randomId() },
        body: JSON.stringify({ channel_session_id: channelSessionId, offset: offset ?? 0 }),
        credentials: "same-origin",
      });
      const text = await res.text();
      const parsed = text ? JSON.parse(text) : null;
      if (!res.ok) {
        const errBody = parsed as ApiErrorBody | null;
        const e = errBody?.error;
        throw new ApiError(
          res.status,
          e?.code ?? "unknown_error",
          e?.details,
          e?.request_id ?? randomId(),
          e?.message,
        );
      }
      return (parsed as { data: AddressBookSummary }).data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["contacts"] });
    },
  });
}
