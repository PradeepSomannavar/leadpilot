"use client";

import { useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { boardKey } from "@/hooks/kanban/useBoard";
import type { BoardData } from "@/lib/kanban/types";
import { pipelineReasons } from "@/lib/leads/pipeline-loss-reasons";

export function usePipelineLossReasons(pipelineId: string): string[] {
  const qc = useQueryClient();
  const settings = qc.getQueryData<BoardData>(boardKey(pipelineId))?.pipeline?.settings ?? null;
  return useMemo(() => pipelineReasons(settings), [settings]);
}
