"use client";

import { useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { chaveDoQuadro } from "@/hooks/kanban/useBoard";
import type { BoardData } from "@/lib/kanban/types";
import { pipelineReasons } from "@/lib/leads/motivos-de-perda-do-funil";

export function useMotivosDePerdaDoFunil(pipelineId: string): string[] {
  const qc = useQueryClient();
  const settings = qc.getQueryData<BoardData>(chaveDoQuadro(pipelineId))?.pipeline?.settings ?? null;
  return useMemo(() => pipelineReasons(settings), [settings]);
}
