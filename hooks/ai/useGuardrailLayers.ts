"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import type { ConfigurableLayer } from "@/lib/agent-engine/guardrails/camadas-da-org";

export interface CamadaDeSeguranca {
  layer: ConfigurableLayer;
  escolha: boolean | null;
  padraoDoAmbiente: boolean;
  efetivo: boolean;
}

interface Response {
  data: { camadas: CamadaDeSeguranca[]; podeEditar: boolean };
}

const KEY = ["ai", "guardrail-layers"] as const;

export function useGuardrailLayers() {
  return useQuery({
    queryKey: KEY,
    queryFn: async () => (await apiClient.get<Response>("/api/v1/ai/guardrail-layers")).data,
  });
}

export function useSetGuardrailLayer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { layer: ConfigurableLayer; enabled: boolean }) =>
      apiClient.put("/api/v1/ai/guardrail-layers", v),
    onSuccess: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}
