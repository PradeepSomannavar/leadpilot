"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef } from "react";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { motivoDaFalhaDaMensagem } from "@/lib/inbox/motivo-da-falha";
import { randomId } from "@/lib/random-id";
import type { Message } from "@/lib/types/messaging";

type Vars = { id: string; conversationIdDestino: string };

interface ForwardingResponse {
  data: Message;
}

interface Intent {
  assinatura: string;
  chave: string;
  emVoo: boolean;
}

export function useEncaminharMensagem() {
  const qc = useQueryClient();
  const t = useT();

  const intent = useRef<Intent | null>(null);

  const openIntent = useCallback(({ id, conversationIdDestino: destinationConversationId }: Vars): Intent => {
    const signature = `${id}:${destinationConversationId}`;
    if (!intent.current || intent.current.assinatura !== signature) {
      intent.current = { assinatura: signature, chave: randomId(), emVoo: false };
    }
    return intent.current;
  }, []);

  const clearIntent = useCallback(() => {
    intent.current = null;
  }, []);

  const mutation = useMutation({
    mutationFn: (vars: Vars) =>
      apiClient.post<ForwardingResponse>(
        `/api/v1/messages/${vars.id}/forward`,
        { conversation_id: vars.conversationIdDestino },
        { idempotencyKey: openIntent(vars).chave },
      ),
    onSuccess: (response, vars) => {
      qc.invalidateQueries({ queryKey: ["messages", vars.conversationIdDestino] });
      qc.invalidateQueries({ queryKey: ["conversations"] });
      intent.current = null;

      const row = response?.data;
      if (row?.status === "failed") {
        toast.error(
          t("Couldn't forward: {motivo}").replace(
            "{motivo}",
            motivoDaFalhaDaMensagem(row, t),
          ),
        );
        return;
      }
      toast.success(t("Message forwarded."));
    },
    onError: showApiError,
    onSettled: () => {
      if (intent.current) intent.current.emVoo = false;
    },
  });

  const mutate = useCallback<typeof mutation.mutate>(
    (vars, options) => {
      const current = openIntent(vars as Vars);
      if (current.emVoo) return;
      current.emVoo = true;
      mutation.mutate(vars, options);
    },
    [mutation, openIntent],
  );

  return { ...mutation, mutate, limparIntencao: clearIntent };
}
