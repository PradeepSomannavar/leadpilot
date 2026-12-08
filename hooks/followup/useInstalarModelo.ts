"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import {
  followupFlowsListQueryKey,
  type FollowupFlowPointerRow,
} from "@/hooks/followup/useFollowupFlows";

export interface TemplateInstallation {
  model_id: string;
  stage_id?: string;
  name?: string;
}

export function useInstallTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: ["followup", "flows", "from-model"],
    mutationFn: async (entry: TemplateInstallation) => {
      const res = await apiClient.post<{ data: FollowupFlowPointerRow }>(
        "/api/v1/ai/followup-flows/from-model",
        entry,
      );
      return res.data;
    },
    onSuccess: (created) => {
      qc.setQueryData<FollowupFlowPointerRow[]>(followupFlowsListQueryKey, (prev) =>
        prev ? [created, ...prev] : [created],
      );
    },
  });
}
