"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useT } from "@/hooks/i18n/useT";
import type { Conversation } from "@/lib/types/messaging";

interface CloseArgs {
  conversation_id: string;
  expected_revision?: number;
  devolver_ao_automatico?: boolean;
}

interface ClosureResponse {
  data: Conversation & { devolucao?: { ok: boolean; motivo?: string } | null };
}

export function useCloseConversation() {
  const qc = useQueryClient();
  const t = useT();

  return useMutation({
    mutationFn: async (args: CloseArgs) => {
      const body: { expected_revision?: number; devolver_ao_automatico?: boolean } = {
        expected_revision: args.expected_revision,
      };
      if (args.devolver_ao_automatico !== undefined) {
        body.devolver_ao_automatico = args.devolver_ao_automatico;
      }
      return apiClient.post<ClosureResponse>(
        `/api/v1/conversations/${args.conversation_id}/close`,
        body,
      );
    },
    onError: (err, args) => {
      qc.invalidateQueries({ queryKey: ["conversations"] });
      qc.invalidateQueries({ queryKey: ["conversation", args.conversation_id] });
      showApiError(err);
    },
    onSuccess: (response, args) => {
      qc.invalidateQueries({ queryKey: ["conversations"] });
      qc.invalidateQueries({ queryKey: ["conversation", args.conversation_id] });

      const returned = response?.data?.devolucao;
      if (!returned || returned.ok) return;
      if (returned.motivo === "contato_sempre_humano") {
        toast.info(
          t(
            "Conversation closed. The AI didn't come back for this contact: they're marked as always human support, and the mark still applies. For the AI to serve them, remove the mark on the contact record.",
          ),
        );
        return;
      }
      if (returned.motivo === "conversa_de_outro_atendente") {
        toast.info(
          t(
            "Conversation closed. The AI didn't come back for this contact: the conversation belongs to another agent, and only a manager can return it to automatic.",
          ),
        );
        return;
      }
      toast.warning(
        t(
          "Conversation closed, but I couldn't return support to automatic — the lock remains. Use Return to automatic in the conversation to try again.",
        ),
      );
    },
  });
}

export function useArchiveConversation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: CloseArgs) => apiClient.patch<{ data: Conversation }>(
      `/api/v1/conversations/${args.conversation_id}`,
      { status: "archived", expected_revision: args.expected_revision },
    ),
    onError: showApiError,
    onSettled: (_data, _error, args) => {
      qc.invalidateQueries({ queryKey: ["conversations"] });
      qc.invalidateQueries({ queryKey: ["conversation", args.conversation_id] });
    },
  });
}

export function useReopenConversation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: CloseArgs) => apiClient.patch<{ data: Conversation }>(
      `/api/v1/conversations/${args.conversation_id}`,
      { status: "open", expected_revision: args.expected_revision },
    ),
    onError: showApiError,
    onSettled: (_data, _error, args) => {
      qc.invalidateQueries({ queryKey: ["conversations"] });
      qc.invalidateQueries({ queryKey: ["conversation", args.conversation_id] });
    },
  });
}
