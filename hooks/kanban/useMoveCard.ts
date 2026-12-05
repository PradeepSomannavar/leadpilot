"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import { releaseLocalEcho, markLocalEcho } from "@/lib/kanban/local-echo";
import { mergeResponseIntoCard } from "@/lib/kanban/owner";
import { ApiError } from "@/lib/api/types";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import type { Lead } from "@/lib/types/leads";
import type { BoardData } from "@/lib/kanban/types";

export interface MoveArgs {
  leadId: string;
  stageId: string;
  positionInStage?: number;
  expectedUpdatedAt: string;
  customFields?: Record<string, unknown>;
  wonReason?: string;
  lostReason?: string;
}

export interface RetomadaPendente {
  leadId: string;
  stageId: string;
}

export interface RecusaDeCampos {
  args: MoveArgs;
  faltando: { chave: string; rotulo: string; tipo?: string; opcoes?: { value: string; label: string }[] }[];
}

interface MoveOptions {
  onCamposFaltando?: (refusal: RecusaDeCampos) => void;
  onRetomada?: (resumption: RetomadaPendente) => void;
}

export function useMoveCard(pipelineId: string, options: MoveOptions = {}) {
  const qc = useQueryClient();
  const queryKey = ["board", pipelineId] as const;

  return useMutation({
    mutationFn: async (args: MoveArgs) => {
      markLocalEcho(args.leadId);
      return apiClient.post<{ data: Lead }>(`/api/v1/leads/${args.leadId}/move`, {
        stage_id: args.stageId,
        ...(args.positionInStage !== undefined
          ? { position_in_stage: args.positionInStage }
          : {}),
        expected_updated_at: args.expectedUpdatedAt,
        ...(args.customFields ? { custom_fields: args.customFields } : {}),
        ...(args.wonReason !== undefined ? { won_reason: args.wonReason } : {}),
        ...(args.lostReason !== undefined ? { lost_reason: args.lostReason } : {}),
      });
    },
    onMutate: async (args) => {
      await qc.cancelQueries({ queryKey });
      const snapshot = qc.getQueryData<BoardData>(queryKey);
      if (snapshot) {
        qc.setQueryData<BoardData>(queryKey, {
          ...snapshot,
          leads: snapshot.leads.map((l) =>
            l.id === args.leadId
              ? {
                  ...l,
                  stage_id: args.stageId,
                  ...(args.positionInStage !== undefined
                    ? { position_in_stage: args.positionInStage }
                    : {}),
                }
              : l,
          ),
        });
      }
      return { snapshot };
    },
    onSuccess: (res, args) => {
      qc.setQueryData<BoardData>(queryKey, (current) =>
        current
          ? {
              ...current,
              leads: current.leads.map((l) =>
                l.id === args.leadId ? mergeResponseIntoCard(l, res.data) : l,
              ),
            }
          : current,
      );
    },
    onError: (err, args, ctx) => {
      if (ctx?.snapshot) qc.setQueryData(queryKey, ctx.snapshot);
      if (err instanceof ApiError && err.status === 409) {
        // Reconcile authoritative state — server already gave new updated_at.
        qc.invalidateQueries({ queryKey });
      }
      if (err instanceof ApiError && err.code === "reabertura_cria_novo" && options.onRetomada) {
        options.onRetomada({ leadId: args.leadId, stageId: args.stageId });
        return;
      }
      const missing = (err instanceof ApiError ? err.details?.faltando : undefined) as
        | RecusaDeCampos["faltando"]
        | undefined;
      if (err instanceof ApiError && err.status === 422 && Array.isArray(missing) && missing.length > 0) {
        if (options.onCamposFaltando) {
          options.onCamposFaltando({ args, faltando: missing });
          return;
        }
      }
      showApiError(err);
    },
    onSettled: (_data, _err, args) => {
      releaseLocalEcho(args.leadId);
      qc.invalidateQueries({ queryKey });
    },
  });
}
