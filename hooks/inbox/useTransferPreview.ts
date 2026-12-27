"use client";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";

export interface TransferNumber {
  channel_session_id: string;
  display_name: string | null;
  phone_number: string | null;
}

export interface TransferDeal {
  leva: boolean;
  dono_user_id: string | null;
}

export interface TransferPreview {
  numero: TransferNumber | null;
  negocio: TransferDeal | null;
}

export function useTransferPreview(conversationId: string, toUserId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["conversation", conversationId, "previa-da-transferencia", toUserId],
    queryFn: async () =>
      apiClient.get<{ data: TransferPreview }>(
        `/api/v1/conversations/${conversationId}/transfer?to_user_id=${encodeURIComponent(toUserId)}`,
      ),
    enabled: enabled && toUserId !== "",
    select: (res) => res.data,
  });
}
