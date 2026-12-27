"use client";
import { usePermission } from "@/hooks/auth/AuthProvider";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import type { AgentInboxSeverity } from "@/lib/ai/agent-inbox-copy";
import type { NoticeDestination } from "@/lib/ai/inbox-destination";

export interface AgentInboxItem {
  id: string;
  kind: string;
  severity: AgentInboxSeverity;
  title: string;
  body: string | null;
  ref_kind: string | null;
  ref_id: string | null;
  status: "open" | "ack" | "resolved";
  created_at: string;
  destination: NoticeDestination;
  link_de_pagamento?: string | null;
}

export interface AgentInboxData {
  items: AgentInboxItem[];
  open_count: number;
}

export function useAgentInbox(status: "open" | "resolved" = "open") {
  const canQuery = usePermission("ai.inbox.view");
  const query = useQuery({
    enabled: canQuery,
    queryKey: ["agent-inbox", status],
    refetchInterval: 30_000,
    queryFn: () =>
      apiClient
        .get<{ data: AgentInboxData }>(`/api/v1/ai/inbox?status=${status}`)
        .then((r) => r.data),
  });
  return { ...query, podeConsultar: canQuery };
}

export function useUpdateInboxItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: "open" | "resolved" }) =>
      apiClient.patch(`/api/v1/ai/inbox/${id}`, { status }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["agent-inbox"] }),
  });
}

export function useTriggerStalledActions() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (runId: string) => apiClient.post(`/api/v1/automation-rules/runs/${runId}/disparar`, {}),
    onSettled: () => qc.invalidateQueries({ queryKey: ["agent-inbox"] }),
  });
}

export function useResolveAllInboxItems() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.post<{ data: { resolved_count: number } }>(
      "/api/v1/ai/inbox/resolve-all",
      {},
    ),
    onSettled: () => qc.invalidateQueries({ queryKey: ["agent-inbox"] }),
  });
}
