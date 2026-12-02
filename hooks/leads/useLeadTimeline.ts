"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";

import { apiClient } from "@/lib/api/client";
import { useRealtimeChannel } from "@/hooks/realtime/useRealtimeChannel";
import { useRefetchDeSeguranca, type RefetchDeSeguranca } from "@/hooks/realtime/useRefetchDeSeguranca";
import type { TimelineItemView } from "@/lib/types/contacts";

export interface TimelineAoVivo {
  itens: TimelineItemView[];
  isLoading: boolean;
  isError: boolean;
  chegouAoVivo: Set<string>;
  realtimeStatus: string;
  seguranca: RefetchDeSeguranca;
}

async function fetchTimeline(leadId: string): Promise<TimelineItemView[]> {
  const res = await apiClient.get<{ data: TimelineItemView[] }>(
    `/api/v1/leads/${leadId}/timeline`,
  );
  if (res && typeof res === "object" && "data" in res) {
    return (res as { data: TimelineItemView[] }).data;
  }
  return res as unknown as TimelineItemView[];
}

function eventId(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as { new?: { id?: unknown } };
  return typeof p.new?.id === "string" ? p.new.id : null;
}

export function useLeadTimeline(
  leadId: string | null,
  contactId: string | null,
): TimelineAoVivo {
  const qc = useQueryClient();
  const queryKey = ["timeline", leadId] as const;
  const [arrivedLive, setArrivedLive] = useState<Set<string>>(new Set());
  const received = useRef<Set<string>>(new Set());

  const query = useQuery({
    queryKey,
    queryFn: () => fetchTimeline(leadId as string),
    enabled: !!leadId,
  });

  const onChange = useCallback(
    (payload: unknown) => {
      qc.invalidateQueries({ queryKey });
      const id = eventId(payload);
      if (!id || received.current.has(id)) return;
      received.current.add(id);
      setArrivedLive(new Set(received.current));
    },
    [qc, queryKey],
  );

  const { status, ultimaEntrega: lastDelivery } = useRealtimeChannel({
    name: leadId ? `timeline-${leadId}` : "timeline-disabled",
    postgresChanges: leadId
      ? {
          event: "INSERT",
          schema: "public",
          table: "crm_lead_activities",
          filter: `lead_id=eq.${leadId}`,
        }
      : undefined,
    onChange,
    enabled: !!leadId,
  });
  void contactId;

  const security = useRefetchDeSeguranca<TimelineItemView[]>({
    queryKey,
    assinatura: (d) => `${d?.length ?? 0}:${d?.[0]?.id ?? ""}`,
    ultimaEntrega: lastDelivery,
    enabled: !!leadId,
  });

  return {
    itens: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    chegouAoVivo: arrivedLive,
    realtimeStatus: status,
    seguranca: security,
  };
}
