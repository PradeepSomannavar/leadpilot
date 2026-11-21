"use client";
/** A CONVERSA INTERNA DA EQUIPE COM A IA QUE ABRIU O CASO — o lado do cliente. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import { randomId } from "@/lib/random-id";
import type { Citation } from "@/lib/ai/citations/types";
import type { CaseChatAuthorKind } from "@/lib/ai/conversa-do-caso/vocabulario";

/** Uma linha de `agent_case_chat_messages`, como o GET a projeta. */
export interface CaseChatMessage {
  id: string;
  /** Agrupa a pergunta e a resposta dela. */
  turn_id: string;
  author_kind: CaseChatAuthorKind;
  author_user_id: string | null;
  /** `null` quando a resposta falhou — ou quando a LGPD apagou. */
  body: string | null;
  /** `null` = deu certo. Não existe coluna `status`. */
  error_code: string | null;
  agent_id: string | null;
  service_stale: boolean;
  redacted_at: string | null;
  created_at: string;
}

/** Quem respondeu, e por quê não foi o agente do caso. */
export interface CaseChatPersona {
  fonte: string;
  nome: string | null;
  motivo: string | null;
}

/** O que a tela precisa saber ANTES de oferecer o campo. */
export interface CaseChatEstado {
  caso_obsoleto: boolean | null;
  contato_bloqueado: boolean | null;
  contato_anonimizado: boolean | null;
  status: string | null;
  /** Falso ⇒ a tela não oferece o clique: numa VPS nova ele sempre falharia. */
  ia_configurada: boolean | null;
}

export interface CaseChatData {
  mensagens: CaseChatMessage[];
  persona: CaseChatPersona | null;
  estado: CaseChatEstado;
}

export function useCaseChat(caseId: string | null) {
  return useQuery({
    queryKey: ["ai-case-chat", caseId],
    enabled: caseId !== null,
    refetchInterval: 15_000,
    // Uma conversa de outra pessoa devolve 404, e repetir não muda isso: a
    // recusa é de visibilidade, não de disponibilidade.
    retry: false,
    queryFn: () =>
      apiClient
        .get<{ data: CaseChatData }>(`/api/v1/ai/cases/${caseId}/chat`)
        .then((r) => r.data),
  });
}

/**
 * 90 segundos, e o número não é folga: o default de mutação é 30s
 * (`lib/api/client.ts`), e uma chamada de modelo com o caso inteiro no contexto …
 */
export function useAskCase() {
  const qc = useQueryClient();
  return useMutation({
    // A resposta do POST carrega os trechos do acervo ligados à pergunta (F3
    // da #1869); a tela os abre no painel logo depois de perguntar.
    mutationFn: ({ id, pergunta }: { id: string; pergunta: string }) =>
      apiClient
        .post<{
          data: { turn_id: string; citacoes?: Citation[] };
        }>(
          `/api/v1/ai/cases/${id}/chat`,
          { turn_id: randomId(), pergunta },
          { timeoutMs: 90_000 },
        )
        .then((r) => r.data),
    onSettled: (_data, _erro, vars) => {
      qc.invalidateQueries({ queryKey: ["ai-case-chat", vars.id] });
    },
  });
}
