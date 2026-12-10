"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";
import { useT } from "@/hooks/i18n/useT";
import type { EnrollmentEvent, DossierNode } from "@/lib/followup/events-readable";
import type { TimingPlan } from "@/lib/followup/timing-plan-display";

export interface StepOutput {
  edge_id: string;
  target_id: string;
  target_rotulo: string;
  quando: string;
}

export interface FollowupEnrollmentDossier {
  id: string;
  status: string;
  current_node_id: string;
  next_eval_at: string | null;
  claimed_until: string | null;
  motor_ocupado: boolean;
  started_at: string;
  completed_at: string | null;
  updated_at: string;
  outcome: string | null;
  cancel_reason: string | null;
  last_error: string | null;
  attempts: number;
  max_attempts: number;
  steps_taken: number;
  contact: { id: string; name: string };
  flow: {
    pointer_id: string;
    name: string | null;
    version_id: string;
  };
  agent_name: string | null;
  no_atual: DossierNode | null;
  nos: DossierNode[];
  saidas: StepOutput[];
  eventos: EnrollmentEvent[];
  eventos_truncados: boolean;
  plano_de_tempo: TimingPlan | null;
  autores: Record<string, string>;
}

export const dossierQueryKey = (id: string) => ["followup", "enrollment", id] as const;

export function useFollowupEnrollment(id: string) {
  return useQuery({
    queryKey: dossierQueryKey(id),
    queryFn: async () => {
      const res = await apiClient.get<{ data: FollowupEnrollmentDossier }>(
        `/api/v1/ai/followups/enrollments/${id}`,
      );
      return res.data;
    },
    staleTime: 10_000,
  });
}

type Intervention = "pause" | "resume" | "snooze" | "skip";

interface Variables {
  id: string;
  acao: Intervention;
  body?: Record<string, unknown>;
}

const NOTICE: Record<Intervention, string> = {
  pause: "Follow-up paused.",
  resume: "Follow-up resumed.",
  snooze: "Follow-up postponed.",
  skip: "Step skipped.",
};

export function useInterveneInFollowup() {
  const t = useT();
  const qc = useQueryClient();
  return useMutation({
    mutationKey: ["followup", "enrollment", "intervencao"],
    mutationFn: async ({ id, acao: action, body }: Variables) => {
      const res = await apiClient.post<{ data: { id: string; status: string; next_eval_at: string | null } }>(
        `/api/v1/ai/followups/enrollments/${id}/${action}`,
        body ?? {},
      );
      return res.data;
    },
    onSuccess: (_data, variables) => {
      void qc.invalidateQueries({ queryKey: dossierQueryKey(variables.id) });
      void qc.invalidateQueries({ queryKey: ["followup", "queue"] });
      toast.success(t(NOTICE[variables.acao]));
    },
    onError: (err) => {
      showApiError(err);
    },
  });
}
