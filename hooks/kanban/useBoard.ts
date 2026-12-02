"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ehEcoLocal } from "@/lib/kanban/local-echo";
import { useRealtimeChannel } from "@/hooks/realtime/useRealtimeChannel";
import { useRefetchDeSeguranca } from "@/hooks/realtime/useRefetchDeSeguranca";
import { apiClient } from "@/lib/api/client";
import type { BoardData } from "@/lib/kanban/types";

/** Fetch board via API route (NOT direct supabase-js). */
async function fetchBoard(pipelineId: string, leadRequest: string | null): Promise<BoardData> {
  const qs = leadRequest ? `?lead=${encodeURIComponent(leadRequest)}` : "";
  const res = await apiClient.get<{ data: BoardData }>(
    `/api/v1/pipelines/${pipelineId}/board${qs}`,
  );
  // apiClient unwraps { data, meta } envelope already in some helpers;
  // ours returns the parsed JSON literally. Handle both shapes safely.
  if (res && typeof res === "object" && "data" in res) {
    return (res as { data: BoardData }).data;
  }
  return res as unknown as BoardData;
}

const PULSE_MS = 1_200;

function eventId(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as { new?: { id?: unknown }; old?: { id?: unknown } };
  const id = p.new?.id ?? p.old?.id;
  return typeof id === "string" ? id : null;
}

export function chaveDoQuadro(pipelineId: string | null) {
  return ["board", pipelineId] as const;
}

export function useBoard(
  pipelineId: string | null,
  leadRequest: string | null = null,
  options?: { enabled?: boolean },
) {
  const qc = useQueryClient();
  const queryKey = useMemo(() => chaveDoQuadro(pipelineId), [pipelineId]);
  const active = !!pipelineId && (options?.enabled ?? true);

  const [pulses, setPulses] = useState<Map<string, number>>(new Map());
  const timers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const query = useQuery({
    queryKey,
    queryFn: () => fetchBoard(pipelineId as string, leadRequest),
    enabled: active,
    refetchOnMount: leadRequest ? "always" : true,
  });

  const onChange = useCallback(
    (payload: unknown) => {
      // Conservative: invalidate the board on any change. Optimistic patches
      // arrive faster via useMoveCard's onMutate;
      qc.invalidateQueries({ queryKey });

      const leadId = eventId(payload);
      if (!leadId || ehEcoLocal(leadId)) return;

      setPulses((current) => {
        const next = new Map(current);
        next.set(leadId, (next.get(leadId) ?? 0) + 1);
        return next;
      });

      const previous = timers.current.get(leadId);
      if (previous) clearTimeout(previous);
      timers.current.set(
        leadId,
        setTimeout(() => {
          timers.current.delete(leadId);
          setPulses((current) => {
            if (!current.has(leadId)) return current;
            const next = new Map(current);
            next.delete(leadId);
            return next;
          });
        }, PULSE_MS),
      );
    },
    [qc, queryKey],
  );

  const { status: realtimeStatus, ultimaEntrega: lastDelivery } = useRealtimeChannel({
    name: pipelineId ? `kanban-${pipelineId}` : "kanban-disabled",
    postgresChanges: pipelineId
      ? {
          event: "*",
          schema: "public",
          table: "crm_leads",
          filter: `pipeline_id=eq.${pipelineId}`,
        }
      : undefined,
    onChange,
    enabled: active,
  });

  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const t of pending.values()) clearTimeout(t);
      pending.clear();
    };
  }, []);

  const security = useRefetchDeSeguranca<BoardData>({
    queryKey,
    assinatura: (d) => {
      const leads = d?.leads ?? [];
      let largest = "";
      for (const l of leads) {
        const u = (l as { updated_at?: string }).updated_at ?? "";
        if (u > largest) largest = u;
      }
      return `${leads.length}:${largest}`;
    },
    ultimaEntrega: lastDelivery,
    enabled: active,
  });

  return { ...query, pulses, realtimeStatus, seguranca: security };
}
