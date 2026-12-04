"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useT } from "@/hooks/i18n/useT";
import type { TeamMember } from "@/hooks/team/useTeamMembers";

const MEMBERS_KEY = ["team", "members"] as const;

export function useReactivateMember() {
  const qc = useQueryClient();
  const t = useT();
  return useMutation({
    mutationFn: async (userId: string) =>
      apiClient.post<{
        data: { user_id: string; reactivated_at?: string; already_active?: boolean };
      }>(`/api/v1/team/${userId}/reactivate`, {}),
    onMutate: async (userId) => {
      await qc.cancelQueries({ queryKey: MEMBERS_KEY });
      const previous = qc.getQueryData<{ data: TeamMember[] }>(MEMBERS_KEY);
      qc.setQueryData<{ data: TeamMember[] }>(MEMBERS_KEY, (old) =>
        old
          ? {
              ...old,
              data: old.data.map((m) =>
                m.user_id === userId ? { ...m, revoked_at: null } : m,
              ),
            }
          : old,
      );
      return { previous };
    },
    onError: (err, _userId, context) => {
      if (context?.previous) qc.setQueryData(MEMBERS_KEY, context.previous);
      showApiError(err);
    },
    onSuccess: () => {
      toast.success(t("Access restored."));
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["team"] });
    },
  });
}
