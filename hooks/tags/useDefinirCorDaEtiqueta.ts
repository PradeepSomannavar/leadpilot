"use client";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { apiClient } from "@/lib/api/client";
import { invalidarCoresDasEtiquetas } from "@/components/tags/CoresDasEtiquetas";
import { useT } from "@/hooks/i18n/useT";

const PORTUGUESE_ERROR: Record<string, string> = {
  validation_failed: "Check the tag and the color.",
  forbidden: "Only a manager or organization admin can change tags.",
  unauthenticated: "Your session expired. Sign in again.",
  mfa_required: "Confirm your second factor to change tags.",
  forbidden_tenant: "You're not in any active organization.",
};

export function useDefinirCorDaEtiqueta() {
  const t = useT();
  const queryClient = useQueryClient();

  async function setColor(tag: string, color: string | null): Promise<boolean> {
    try {
      await apiClient.post("/api/v1/tags/vocabulario", {
        acao: "definir_cor",
        tag,
        destino: null,
        cor: color,
      });
      invalidarCoresDasEtiquetas(queryClient);
      return true;
    } catch (error) {
      const code = (error as { code?: string } | null)?.code ?? "internal_error";
      toast.error(t(PORTUGUESE_ERROR[code] ?? "Couldn't complete this right now. Try again."));
      return false;
    }
  }

  return { definirCor: setColor };
}
