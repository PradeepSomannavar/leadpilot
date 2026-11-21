"use client";
import { useQueries, useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import { chaveDoFunil, type EstadoDoMapeamento } from "@/hooks/pipelines/useAgentMapping";
import type { Pipeline } from "@/lib/kanban/types";

/**
 * As etapas de funil que podem armar um gatilho de follow-up — com NOME, e
 * sabendo de que funil cada uma é.
 */

export interface EtapaDeGatilho {
  stageId: string;
  stageName: string;
  pipelineId: string;
  pipelineName: string;
  /** `is_lost` do agent-mapping: a etapa fecha o negócio como perda e exige motivo. */
  isPerda: boolean;
  /** `settings` do funil na lista de funis — o vocabulário de motivos extras. */
  settingsDoFunil: unknown;
}

export interface EtapasDeGatilho {
  /** Todas as etapas ativas da org, agrupáveis por funil, na ordem do funil. */
  etapas: EtapaDeGatilho[];
  /** `true` enquanto QUALQUER funil ainda não respondeu — o seletor não deve mentir "vazio". */
  carregando: boolean;
  /**
   * `true` quando alguma leitura FALHOU. Lista vazia por falha e lista vazia por
   * não haver etapa são estados diferentes, e quem lê precisa distinguir:
   */
  falhou: boolean;
}

/** «Etapa · Funil». Todo funil nasce com «Novo / Em andamento / Ganho / Perdido»: */
export function nomeDaEtapa(etapa: EtapaDeGatilho): string {
  return `${etapa.stageName} · ${etapa.pipelineName}`;
}

/** Agrupa por funil preservando a ordem em que as etapas chegaram (a ordem do funil). */
export function etapasPorFunil(
  etapas: EtapaDeGatilho[],
): Array<{ id: string; nome: string; etapas: EtapaDeGatilho[] }> {
  const funis: Array<{ id: string; nome: string; etapas: EtapaDeGatilho[] }> = [];
  for (const etapa of etapas) {
    let grupo = funis.find((f) => f.id === etapa.pipelineId);
    if (!grupo) {
      grupo = { id: etapa.pipelineId, nome: etapa.pipelineName, etapas: [] };
      funis.push(grupo);
    }
    grupo.etapas.push(etapa);
  }
  return funis;
}

export function useEtapasDeGatilho(habilitado = true): EtapasDeGatilho {
  const funis = useQuery({
    queryKey: ["pipelines"],
    queryFn: async () => apiClient.get<{ data: Pipeline[] }>("/api/v1/pipelines"),
    staleTime: 60_000,
    enabled: habilitado,
  });

  const lista = funis.data?.data ?? [];

  // Uma consulta por funil: a org típica tem um punhado deles, e a alternativa
  // (uma rota nova que devolvesse todas as etapas de todos os funis) seria um …
  const porFunil = useQueries({
    queries: lista.map((funil) => ({
      queryKey: chaveDoFunil(funil.id),
      queryFn: () =>
        apiClient
          .get<{ data: EstadoDoMapeamento }>(
            `/api/v1/pipelines/${encodeURIComponent(funil.id)}/agent-mapping`,
          )
          .then((r) => r.data),
      staleTime: 60_000,
      enabled: habilitado,
    })),
  });

  const etapas: EtapaDeGatilho[] = [];
  lista.forEach((funil, i) => {
    for (const etapa of porFunil[i]?.data?.etapas ?? []) {
      etapas.push({
        stageId: etapa.id,
        stageName: etapa.name,
        pipelineId: funil.id,
        pipelineName: funil.name,
        isPerda: etapa.is_lost === true,
        settingsDoFunil: (funil as { settings?: unknown }).settings ?? null,
      });
    }
  });

  return {
    etapas,
    carregando: funis.isLoading || porFunil.some((q) => q.isLoading),
    falhou: funis.isError || porFunil.some((q) => q.isError),
  };
}
