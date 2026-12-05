"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { toast } from "sonner";
import { translate } from "@/lib/i18n/dicionario";
import { currentLanguage } from "@/lib/i18n/IdiomaProvider";

export function mensagemDeBloqueioPorVinculo(
  details: Record<string, unknown> | undefined,
  t: (text: string) => string,
): string | null {
  const byTable = details?.por_tabela as Record<string, unknown> | undefined;
  const n = byTable?.calendar_appointments;
  if (typeof n !== "number" || n < 1) return null;
  return n === 1
    ? t("This contact has 1 appointment in the Calendar. Cancel or delete the appointment before deleting the contact.")
    : t("This contact has {n} appointments in the Calendar. Cancel or delete the appointments before deleting the contact.").replace(
        "{n}",
        String(n),
      );
}

function linkedBlockToast(err: ApiError): boolean {
  const t = (s: string) => translate(s, currentLanguage());
  const message = mensagemDeBloqueioPorVinculo(err.details, t);
  if (!message) return false;
  toast.error(message, {
    action: {
      label: t("Open Calendar"),
      onClick: () => {
        window.location.href = "/app/agenda";
      },
    },
  });
  return true;
}

export function useDeleteContact() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (contactId: string) =>
      apiClient.delete<unknown>(`/api/v1/contacts/${contactId}`),
    onError: (err) => {
      if (err instanceof ApiError && linkedBlockToast(err)) return;
      showApiError(err);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["contacts"] });
    },
  });
}
