"use client";

import { toast } from "sonner";
import { useT } from "@/hooks/i18n/useT";
import { translate } from "@/lib/i18n/dicionario";
import { currentLanguage } from "@/lib/i18n/IdiomaProvider";
import { ApiError } from "@/lib/api/types";
import { failureKind } from "@/lib/api/retentativa";

type Variant = "error" | "warning" | "info";

const COPY: Record<string, { variant: Variant; msg?: string }> = {
  body_malformed: {
    variant: "error",
    msg: "Invalid request. Reload and try again.",
  },
  cursor_malformed: {
    variant: "error",
    msg: "Failed to paginate. Go back to the start.",
  },
  validation_error: {
    variant: "error",
    msg: "Invalid data. Check the highlighted fields.",
  },
  auth_required: {
    variant: "warning",
    msg: "Session expired. Log in again.",
  },
  forbidden_role: {
    variant: "warning",
    msg: "You don't have permission for this action.",
  },
  resource_not_found: {
    variant: "error",
    msg: "Resource not found or already removed.",
  },
  tenant_not_found: {
    variant: "error",
    msg: "Organization not found.",
  },
  idempotency_conflict: {
    variant: "warning",
    msg: "Operation already processed.",
  },
  conversation_already_claimed: {
    variant: "warning",
    msg: "Another agent already took it.",
  },
  invalid_state: {
    variant: "warning",
    msg: "This case has already been answered or closed.",
  },
  rate_limited: {
    variant: "warning",
    msg: "Easy — too many attempts. Wait a few seconds.",
  },
  wacalls_not_connected: { variant: "warning" },
  lgpd_anonymization_irreversible: {
    variant: "error",
    msg: "This action can't be undone: the contact has already been anonymized.",
  },
  internal_error: {
    variant: "error",
    msg: "Internal error. Try again in a moment.",
  },

  agenda_horario_indisponivel: { variant: "warning" },
  agenda_fora_da_jornada: { variant: "warning" },
  agenda_tipo_desativado: { variant: "warning" },
  agenda_sem_responsavel: { variant: "warning" },
  agenda_disponibilidade_invalida: { variant: "error" },
  agenda_listagem_sem_recorte: { variant: "info" },

  lost_reason_required: { variant: "warning" },
  lost_reason_invalid: { variant: "warning" },

  credential_in_use: { variant: "warning" },

  empresa_sem_email: { variant: "warning" },
};

function requestIdOfError(err: unknown): string | undefined {
  if (typeof err !== "object" || err === null) return undefined;
  const id = (err as { requestId?: unknown }).requestId;
  return typeof id === "string" && id.length > 0 ? id : undefined;
}

function toastFor(err: unknown, t: (text: string) => string): void {
  if (err instanceof ApiError) {
    const entry = COPY[err.code];
    const description = err.requestId ? `ID: ${err.requestId}` : undefined;
    if (entry) {
      const fn =
        entry.variant === "warning"
          ? toast.warning
          : entry.variant === "info"
            ? toast.info
            : toast.error;
      fn(entry.msg ? t(entry.msg) : t(err.message ?? err.code), { description });
      return;
    }
    toast.error(t(err.message) || err.code, { description });
    return;
  }
  const requestId = requestIdOfError(err);
  const typeLocal = failureKind(err);
  if (typeLocal === "tempo_esgotado" || typeLocal === "sem_conexao") {
    const textLocal =
      typeLocal === "tempo_esgotado"
        ? t("The query timed out. Try again.")
        : t("No connection to the server. Check the network and try again.");
    toast.warning(textLocal, { description: requestId ? `ID: ${requestId}` : undefined });
    return;
  }
  const generic = t("Unexpected error. Please try again.");
  if (requestId) {
    toast.error(generic, { description: `ID: ${requestId}` });
    return;
  }
  toast.error(generic);
}

export function showApiError(err: unknown): void {
  toastFor(err, (textLocal2) => translate(textLocal2, currentLanguage()));
}

export function useApiErrorHandler(): (err: unknown) => void {
  const t = useT();
  return (err: unknown) => toastFor(err, t);
}
