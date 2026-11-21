"use client";

import { toast } from "sonner";
import { useT } from "@/hooks/i18n/useT";
import { traduzir } from "@/lib/i18n/dicionario";
import { idiomaAtual } from "@/lib/i18n/IdiomaProvider";
import { ApiError } from "@/lib/api/types";
import { tipoDeFalha } from "@/lib/api/retentativa";

type Variant = "error" | "warning" | "info";

/** `msg` é OPCIONAL de propósito. */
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
  // Sem `msg`: a rota diz o que fazer (esperar, ou reparear), e o tom é de
  // espera, não de quebra — o número continua pareado.
  wacalls_not_connected: { variant: "warning" },
  lgpd_anonymization_irreversible: {
    variant: "error",
    msg: "This action can't be undone: the contact has already been anonymized.",
  },
  internal_error: {
    variant: "error",
    msg: "Internal error. Try again in a moment.",
  },

  // ---- Agenda ----
  agenda_horario_indisponivel: { variant: "warning" },
  agenda_fora_da_jornada: { variant: "warning" },
  agenda_tipo_desativado: { variant: "warning" },
  agenda_sem_responsavel: { variant: "warning" },
  // Esta é da CONFIGURAÇÃO e não de quem está marcando — erro mesmo, e a rota
  // já diz qual campo está errado.
  agenda_disponibilidade_invalida: { variant: "error" },
  // Sem período/alvo a rota recusa em vez de devolver lista vazia — e está
  // certa:
  agenda_listagem_sem_recorte: { variant: "info" },

  // ---- Motivo da perda (issue #917) ----
  lost_reason_required: { variant: "warning" },
  lost_reason_invalid: { variant: "warning" },

  // ---- Chaves de IA em uso ----
  credential_in_use: { variant: "warning" },

  // ---- Link de pagamento pelo dono (D-15) ----
  empresa_sem_email: { variant: "warning" },
};

/** `requestId` de um erro que NÃO é `ApiError`. */
function requestIdDoErro(err: unknown): string | undefined {
  if (typeof err !== "object" || err === null) return undefined;
  const id = (err as { requestId?: unknown }).requestId;
  return typeof id === "string" && id.length > 0 ? id : undefined;
}

/**
 * `t` chega pronto de fora: `showApiError` resolve via `idiomaAtual()` (fora da
 * árvore React), `useApiErrorHandler` via `useT()` (dentro dela).
 */
function toastFor(err: unknown, t: (texto: string) => string): void {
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
      // `entry.msg ?? err.message`: entrada sem `msg` declara só o tom e deixa
      // passar o texto da rota, que costuma ser mais específico.
      fn(entry.msg ? t(entry.msg) : t(err.message ?? err.code), { description });
      return;
    }
    toast.error(t(err.message) || err.code, { description });
    return;
  }
  const requestId = requestIdDoErro(err);
  // Tempo esgotado e conexão caída chegam aqui como `DOMException`
  // (`TimeoutError`) e `TypeError`, e caíam no genérico abaixo:
  const tipo = tipoDeFalha(err);
  if (tipo === "tempo_esgotado" || tipo === "sem_conexao") {
    const texto =
      tipo === "tempo_esgotado"
        ? t("The query timed out. Try again.")
        : t("No connection to the server. Check the network and try again.");
    toast.warning(texto, { description: requestId ? `ID: ${requestId}` : undefined });
    return;
  }
  const generico = t("Unexpected error. Please try again.");
  if (requestId) {
    toast.error(generico, { description: `ID: ${requestId}` });
    return;
  }
  toast.error(generico);
}

/**
 * `showApiError` é passado por REFERÊNCIA como `onError` em ~80 lugares, a
 * maioria dentro de `useMutation` — não pode virar hook.
 */
export function showApiError(err: unknown): void {
  toastFor(err, (texto) => traduzir(texto, idiomaAtual()));
}

export function useApiErrorHandler(): (err: unknown) => void {
  const t = useT();
  return (err: unknown) => toastFor(err, t);
}
