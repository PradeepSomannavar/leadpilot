"use client";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";

export interface NumeroDaTransferencia {
  channel_session_id: string;
  display_name: string | null;
  phone_number: string | null;
}

export interface NegocioDaTransferencia {
  leva: boolean;
  dono_user_id: string | null;
}

export interface PreviaDaTransferencia {
  numero: NumeroDaTransferencia | null;
  negocio: NegocioDaTransferencia | null;
}

export function usePreviaDaTransferencia(conversationId: string, toUserId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["conversation", conversationId, "previa-da-transferencia", toUserId],
    queryFn: async () =>
      apiClient.get<{ data: PreviaDaTransferencia }>(
        `/api/v1/conversations/${conversationId}/transfer?to_user_id=${encodeURIComponent(toUserId)}`,
      ),
    enabled: enabled && toUserId !== "",
    select: (res) => res.data,
  });
}
