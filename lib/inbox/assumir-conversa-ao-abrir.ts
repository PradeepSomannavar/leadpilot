"use client";
/** ABRIR UMA CONVERSA E ASSUMI-LA — um pedido só, numa implementação só (#3483). */
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";

export interface ContextoDoClaim {
  /** Quem clicou — é ele quem vira dono da conversa livre. */
  userId: string;
  /** O `t` da tela: as frases saem no idioma de quem clicou. */
  t: (texto: string) => string;
}

/** O que a releitura precisa: só o dono, para dizer a verdade no 409. */
interface ConversaRelida {
  assigned_to_user_id?: string | null;
  assigned_to_user_name?: string | null;
}

/**
 * Assume a conversa recém-aberta SE ela estiver livre. Devolve `true` quando o
 * dono é (ou passou a ser) quem chamou.
 */
export async function assumirConversaAoAbrir(
  conversationId: string,
  { userId, t }: ContextoDoClaim,
): Promise<boolean> {
  try {
    await apiClient.post(`/api/v1/conversations/${conversationId}/claim`, {
      expected_assignee: null,
    });
    return true;
  } catch (err) {
    // Só o 409 é "já tinha dono" — e o dono pode ser você (a conversa fechada
    // reabre com o dono antigo).
    if (!(err instanceof ApiError && err.status === 409)) {
      showApiError(err);
      return false;
    }
    const conversa = await apiClient
      .get<{ data: ConversaRelida }>(`/api/v1/conversations/${conversationId}`)
      .then((r) => r.data)
      .catch(() => null);
    const assumiu = conversa?.assigned_to_user_id === userId;
    if (!assumiu) {
      toast.info(
        `${t("The conversation on this number is with")} ${
          conversa?.assigned_to_user_name ?? t("another agent")
        }.`,
      );
    }
    return assumiu;
  }
}
