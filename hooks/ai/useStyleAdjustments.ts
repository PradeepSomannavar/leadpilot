"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import type { StyleAdjustment } from "@/lib/agent-engine/guardrails/ajustes-de-estilo-da-org";

export interface AjusteDeEstiloDaTela {
  ajuste: StyleAdjustment;
  enabled: boolean;
}

interface Response {
  data: { ajustes: AjusteDeEstiloDaTela[]; podeEditar: boolean };
}

const KEY = ["ai", "style-adjustments"] as const;

export function useStyleAdjustments() {
  return useQuery({
    queryKey: KEY,
    queryFn: async () => (await apiClient.get<Response>("/api/v1/ai/style-adjustments")).data,
  });
}

export function useSetStyleAdjustment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { ajuste: StyleAdjustment; enabled: boolean }) =>
      apiClient.put("/api/v1/ai/style-adjustments", input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}
