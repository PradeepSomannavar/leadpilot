"use client";
import { useQuery } from "@tanstack/react-query";

import { usePermission } from "@/hooks/auth/AuthProvider";

import { apiClient } from "@/lib/api/client";

export function useAutomationEnabled() {
  const canQuery = usePermission("ai.automatico.view");
  return useQuery({
    enabled: canQuery,
    queryKey: ["ai", "automatico-ativo"],
    queryFn: async () => {
      const r = await apiClient.get<{ data: { ativo: boolean } }>(
        "/api/v1/ai/automation-active",
      );
      return r.data.ativo;
    },
    staleTime: 5 * 60_000,
    retry: 1,
  });
}
