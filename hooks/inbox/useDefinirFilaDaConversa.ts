"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";

export function useDefinirFilaDaConversa() {
  const qc = useQueryClient();
  const t = useT();

  return useMutation({
    mutationFn: async ({
      conversationId,
      sectorId,
    }: {
      conversationId: string;
      sectorId: string;
    }) =>
      apiClient.put<{ data: { id: string; sector_id: string | null; redistribuiu: boolean } }>(
        `/api/v1/conversations/${conversationId}/sector`,
        { sector_id: sectorId },
      ),
    onError: (err, args) => {
      qc.invalidateQueries({ queryKey: ["conversations"] });
      qc.invalidateQueries({ queryKey: ["conversation", args.conversationId] });
    },
    onSuccess: (_res, args) => {
      qc.invalidateQueries({ queryKey: ["conversations"] });
      qc.invalidateQueries({ queryKey: ["conversation", args.conversationId] });
      qc.invalidateQueries({ queryKey: ["conversation-counts"] });
      toast.success(t("Conversation moved to the queue."));
    },
  });
}
