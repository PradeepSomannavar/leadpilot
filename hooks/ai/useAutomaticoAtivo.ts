"use client";
import { useQuery } from "@tanstack/react-query";

import { usePermission } from "@/hooks/auth/AuthProvider";

import { apiClient } from "@/lib/api/client";

/** A org tem atendimento automático de pé? */
export function useAutomaticoAtivo() {
  const podeConsultar = usePermission("ai.automatico.view");
  return useQuery({
    enabled: podeConsultar,
    queryKey: ["ai", "automatico-ativo"],
    queryFn: async () => {
      const r = await apiClient.get<{ data: { ativo: boolean } }>(
        "/api/v1/ai/automatico-ativo",
      );
      return r.data.ativo;
    },
    staleTime: 5 * 60_000,
    // Silencioso de propósito: é um rótulo, não uma operação. Um toast de erro
    // aqui interromperia o atendimento por causa de um adjetivo.
    retry: 1,
  });
}
