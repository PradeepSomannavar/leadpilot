"use client";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import type { ContaDeAnuncio, LinhaDeCampanha } from "@/lib/plataformas-de-anuncio/types";


export interface ContasResposta {
  contas: ContaDeAnuncio[];
  conta_padrao: string | null;
}

export interface CampanhasResposta {
  campanhas: LinhaDeCampanha[];
  periodo: { from: string; to: string };
  account_id: string;
  lido_em: string;
  avisos: string[];
}

export function useMetaAdAccounts(enabled: boolean) {
  return useQuery({
    queryKey: ["ads", "meta", "accounts"],
    queryFn: async () => apiClient.get<{ data: ContasResposta }>("/api/v1/ads/meta/accounts"),
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

interface CampaignParameters {
  contaId: string | null;
  de: string;
  ate: string;
}

export function useMetaCampaigns({ contaId: accountId, de: from, ate: until }: CampaignParameters) {
  return useQuery({
    queryKey: ["ads", "meta", "campaigns", accountId, from, until],
    queryFn: async () => {
      const qs = new URLSearchParams({ account_id: accountId as string, from: from, to: until });
      return apiClient.get<{ data: CampanhasResposta }>(`/api/v1/ads/meta/campaigns?${qs}`, {
        timeoutMs: 45_000,
      });
    },
    enabled: Boolean(accountId),
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
}
