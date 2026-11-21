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

/** O corpo de sucesso da rota: `ok(...)` embrulha a mensagem em `{ data }`. */
interface RespostaDoEncaminhamento {
  data: Message;
}

/**
 * A INTENÇÃO de encaminhar: qual mensagem, para qual conversa — e a chave de
 * idempotência que a representa no servidor.
 */
interface Intencao {
  /** `mensagemId:conversaDeDestino`, a identidade da intenção. */
  assinatura: string;
  /** A chave que vai no `Idempotency-Key` desta intenção. */
  chave: string;
  /** Já há um POST desta intenção em voo? Ver o bloqueio do segundo clique. */
  emVoo: boolean;
}

/** Encaminhar uma mensagem para outra conversa (#2835). */
export function useEncaminharMensagem() {
  const qc = useQueryClient();
  const t = useT();

  const intencao = useRef<Intencao | null>(null);

  /** A intenção atual — criando-a (com chave nova) quando ela muda. */
  const abrirIntencao = useCallback(({ id, conversationIdDestino }: Vars): Intencao => {
    const assinatura = `${id}:${conversationIdDestino}`;
    if (!intencao.current || intencao.current.assinatura !== assinatura) {
      intencao.current = { assinatura, chave: randomId(), emVoo: false };
    }
    return intencao.current;
  }, []);

  /** Zerar a intenção: o diálogo fechou, o próximo encaminhamento é outro. */
  const limparIntencao = useCallback(() => {
    intencao.current = null;
  }, []);

  const mutation = useMutation({
    mutationFn: (vars: Vars) =>
      apiClient.post<RespostaDoEncaminhamento>(
        `/api/v1/messages/${vars.id}/forward`,
        { conversation_id: vars.conversationIdDestino },
        { idempotencyKey: abrirIntencao(vars).chave },
      ),
    onSuccess: (resposta, vars) => {
      // O fio do DESTINO ganha a mensagem; a conversa de origem não muda.
      qc.invalidateQueries({ queryKey: ["messages", vars.conversationIdDestino] });
      qc.invalidateQueries({ queryKey: ["conversations"] });
      // Encaminhamento concluído: a intenção morre aqui. Sem isto, encaminhar
      // DE NOVO a mesma mensagem para a mesma conversa reusaria a chave e o …
      intencao.current = null;

      // A rota responde 201 nos DOIS desfechos: entregue e `failed` (canal
      // caído, sessão expirada, número banido — o envio marca a linha e devolve …
      const linha = resposta?.data;
      if (linha?.status === "failed") {
        toast.error(
          t("Couldn't forward: {motivo}").replace(
            "{motivo}",
            motivoDaFalhaDaMensagem(linha, t),
          ),
        );
        return;
      }
      toast.success(t("Message forwarded."));
    },
    onError: showApiError,
    onSettled: () => {
      // A intenção pode ter sido zerada no `onSuccess`; o que sai de voo é a
      // que estiver aqui.
      if (intencao.current) intencao.current.emVoo = false;
    },
  });

  /** O clique de encaminhar, com a barreira do segundo clique. */
  const mutate = useCallback<typeof mutation.mutate>(
    (vars, opcoes) => {
      const atual = abrirIntencao(vars as Vars);
      if (atual.emVoo) return;
      atual.emVoo = true;
      mutation.mutate(vars, opcoes);
    },
    [mutation, abrirIntencao],
  );

  return { ...mutation, mutate, limparIntencao };
}
