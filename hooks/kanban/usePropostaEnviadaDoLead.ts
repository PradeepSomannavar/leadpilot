"use client";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";

interface ProposalSummary {
  status: string;
  numero: number | null;
  ano: number | null;
}

export function usePropostaEnviadaDoLead(leadId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["proposals", "por-lead", leadId],
    queryFn: async () => apiClient.get<{ data: ProposalSummary[] }>(`/api/v1/proposals?lead_id=${leadId}`),
    enabled,
    select: (res) => res.data.find((p) => p.status !== "rascunho" && p.status !== "cancelada" && p.numero) ?? null,
  });
}
