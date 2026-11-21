"use client";

import { useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { chaveDoQuadro } from "@/hooks/kanban/useBoard";
import type { BoardData } from "@/lib/kanban/types";
import { motivosDoFunil } from "@/lib/leads/motivos-de-perda-do-funil";

/** OS MOTIVOS DE PERDA CADASTRADOS NO FUNIL DESTE CARD. */
export function useMotivosDePerdaDoFunil(pipelineId: string): string[] {
  const qc = useQueryClient();
  // A MESMA chave de `useBoard`, não uma literal igual: literal igual é igual só
  // até alguém mudar um dos lados, e aí este hook devolve `[]` sem erro nenhum.
  const settings = qc.getQueryData<BoardData>(chaveDoQuadro(pipelineId))?.pipeline?.settings ?? null;
  return useMemo(() => motivosDoFunil(settings), [settings]);
}
