"use client";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import {
  type ModoDeEtiqueta,
  marcadoresEscolhidos,
} from "@/lib/inbox/marcador-da-conversa";

export interface ConversationCounts {
  fila?: number;
  automatico?: number;
  unassigned: number;
  mine: number;
  all: number;
  closed?: number;
  archived?: number;
  por_fila?: Record<string, number>;
}

export interface FiltrosDaContagem {
  unread?: boolean;
  tag?: string | readonly string[];
  tagMode?: ModoDeEtiqueta;
  channel_session_id?: string;
  assigned_to?: string;
  sector_id?: string;
}

export function useConversationCounts(
  orgId: string | null,
  filters: FiltrosDaContagem = {},
) {
  const qs = new URLSearchParams();
  if (filters.unread) qs.set("unread", "true");
  for (const marker of marcadoresEscolhidos(
    typeof filters.tag === "string" ? [filters.tag] : (filters.tag ?? []),
  ))
    qs.append("tag", marker);
  if (filters.tagMode === "ou") qs.set("modo", "ou");
  if (filters.channel_session_id) qs.set("channel_session_id", filters.channel_session_id);
  if (filters.assigned_to) qs.set("assigned_to", filters.assigned_to);
  if (filters.sector_id) qs.set("sector_id", filters.sector_id);
  const suffix = qs.toString();

  return useQuery({
    queryKey: ["conversation-counts", orgId, suffix],
    enabled: !!orgId,
    refetchInterval: 30_000,
    queryFn: () =>
      apiClient
        .get<{ data: ConversationCounts }>(
          `/api/v1/conversations/counts${suffix ? `?${suffix}` : ""}`,
        )
        .then((r) => r.data),
  });
}
