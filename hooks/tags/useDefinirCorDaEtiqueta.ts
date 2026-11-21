"use client";
/** O escritor `definir_cor` na mão de quem CRIA a etiqueta (#2718). */
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { apiClient } from "@/lib/api/client";
import { invalidarCoresDasEtiquetas } from "@/components/tags/CoresDasEtiquetas";
import { useT } from "@/hooks/i18n/useT";

/** Cada recusa do servidor vira uma frase que diz O QUE FAZER (espelho do painel). */
const ERRO_EM_PORTUGUES: Record<string, string> = {
  validation_failed: "Check the tag and the color.",
  forbidden: "Only a manager or organization admin can change tags.",
  unauthenticated: "Your session expired. Sign in again.",
  mfa_required: "Confirm your second factor to change tags.",
  forbidden_tenant: "You're not in any active organization.",
};

export function useDefinirCorDaEtiqueta() {
  const t = useT();
  const queryClient = useQueryClient();

  /** Grava a cor no vocabulário. `false` quando o servidor recusou (com toast). */
  async function definirCor(tag: string, cor: string | null): Promise<boolean> {
    try {
      await apiClient.post("/api/v1/tags/vocabulario", {
        acao: "definir_cor",
        tag,
        destino: null,
        cor,
      });
      // O chip da lista, o ponto e o filtro leem o mapa do provider (staleTime
      // de 5 min):
      invalidarCoresDasEtiquetas(queryClient);
      return true;
    } catch (erro) {
      const codigo = (erro as { code?: string } | null)?.code ?? "internal_error";
      toast.error(t(ERRO_EM_PORTUGUES[codigo] ?? "Couldn't complete this right now. Try again."));
      return false;
    }
  }

  return { definirCor };
}
