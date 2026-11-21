"use client";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import type { ContaDeAnuncio, LinhaDeCampanha } from "@/lib/plataformas-de-anuncio/types";

/** Os dois hooks da tela de Meta Ads. */

export interface ContasResposta {
  contas: ContaDeAnuncio[];
  conta_padrao: string | null;
}

export interface CampanhasResposta {
  campanhas: LinhaDeCampanha[];
  periodo: { from: string; to: string };
  account_id: string;
  lido_em: string;
  /** Ressalvas da leitura, para a tabela poder explicar uma coluna vazia. */
  avisos: string[];
}

/** As contas alcançadas pelo token. Muda raramente — daí o `staleTime` alto. */
export function useMetaAdAccounts(enabled: boolean) {
  return useQuery({
    queryKey: ["ads", "meta", "accounts"],
    queryFn: async () => apiClient.get<{ data: ContasResposta }>("/api/v1/ads/meta/accounts"),
    enabled,
    // 5 minutos: a lista de contas de um token não muda durante uma sessão de
    // trabalho, e recarregá-la a cada troca de período gastaria cota à toa.
    staleTime: 5 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

interface ParametrosDeCampanhas {
  contaId: string | null;
  de: string;
  ate: string;
}

/** A tabela do período. */
export function useMetaCampaigns({ contaId, de, ate }: ParametrosDeCampanhas) {
  return useQuery({
    queryKey: ["ads", "meta", "campaigns", contaId, de, ate],
    queryFn: async () => {
      const qs = new URLSearchParams({ account_id: contaId as string, from: de, to: ate });
      return apiClient.get<{ data: CampanhasResposta }>(`/api/v1/ads/meta/campaigns?${qs}`, {
        // ⚠️ OBRIGATÓRIO, não afinação. O `DEFAULT_TIMEOUT_MS` do apiClient é
        // 10s, e esta rota espera DUAS chamadas à plataforma cujo teto próprio …
        timeoutMs: 45_000,
      });
    },
    enabled: Boolean(contaId),
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
}
