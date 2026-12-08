"use client";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";

export type { AtRiskLead } from "@/app/api/v1/leads/at-risk/route";
import type { AtRiskLead } from "@/app/api/v1/leads/at-risk/route";
import type { RequestWithoutNextStep, ProposalAwaitingReview, ExpiredProposalWithoutFollowup } from "@/lib/leads/radar-de-risco";

export interface AtRiskData {
  items: AtRiskLead[];
  counts: { critico: number; em_risco: number; em_voo: number };
  total: number;
  sem_proximo_passo: RequestWithoutNextStep[];
  total_sem_proximo_passo: number;
  propostas_vencidas_sem_retomada: ExpiredProposalWithoutFollowup[];
  propostas_esperando_revisao: ProposalAwaitingReview[];
}

export function useAtRiskLeads() {
  return useQuery({
    queryKey: ["leads-at-risk"],
    refetchInterval: 60_000,
    queryFn: () =>
      apiClient.get<{ data: AtRiskData }>(`/api/v1/leads/at-risk`).then((r) => r.data),
  });
}
