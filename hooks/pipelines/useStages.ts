"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";

import { chaveDoQuadro } from "@/hooks/kanban/useBoard";

import { chaveDoFunil } from "./useAgentMapping";

/** Criar, editar e arquivar etapa do funil — a escrita da tela de etapas. */

const rota = (pipelineId: string) =>
  `/api/v1/pipelines/${encodeURIComponent(pipelineId)}/stages`;

const daEtapa = (pipelineId: string, stageId: string) =>
  `${rota(pipelineId)}/${encodeURIComponent(stageId)}`;

/** O que o PATCH aceita. `depois_de` é o vizinho da ESQUERDA (`null` = primeira coluna). */
export interface PatchDeEtapa {
  name?: string;
  is_won?: boolean;
  is_lost?: boolean;
  depois_de?: string | null;
  /**
   * Probabilidade de ganho da etapa, 0–100. `null` limpa a calibração — e a
   * previsão volta a reportar a etapa no balde "sem probabilidade".
   */
  win_probability?: number | null;
  /** Negócio que entra nesta etapa abre um aviso na Central (migration 0440). */
  avisar_na_central?: boolean;
  /**
   * Janela de "esfriando" da etapa, em HORAS (issue #1532). `null` limpa a
   * configuração e a etapa volta ao padrão de 24 h/72 h.
   */
  expected_duration_hours?: number | null;
}

function useReler(pipelineId: string) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: chaveDoFunil(pipelineId) });
    /**
     * ⚠️ E O QUADRO TAMBÉM (#3874). Renomear, reordenar ou desativar etapa aqui
     * é uma escrita em `crm_stages` — a MESMA tabela que desenha o Kanban.
     */
    void qc.invalidateQueries({ queryKey: chaveDoQuadro(pipelineId) });
  };
}

export function useCriarEtapa(pipelineId: string) {
  const reler = useReler(pipelineId);
  return useMutation({
    mutationFn: (name: string) => apiClient.post<unknown>(rota(pipelineId), { name }),
    onSettled: reler,
  });
}

export function useEditarEtapa(pipelineId: string) {
  const reler = useReler(pipelineId);
  return useMutation({
    mutationFn: ({ stageId, patch }: { stageId: string; patch: PatchDeEtapa }) =>
      apiClient.patch<unknown>(daEtapa(pipelineId, stageId), patch),
    onSettled: reler,
  });
}

export function useArquivarEtapa(pipelineId: string) {
  const reler = useReler(pipelineId);
  return useMutation({
    // Sem destino é uma pergunta legítima, não um pedido pela metade:
    mutationFn: ({ stageId, destinoId }: { stageId: string; destinoId: string | null }) =>
      apiClient.delete<unknown>(
        destinoId
          ? `${daEtapa(pipelineId, stageId)}?destino=${encodeURIComponent(destinoId)}`
          : daEtapa(pipelineId, stageId),
      ),
    onSettled: reler,
  });
}
