/** `statuses[]` da Cloud API → colunas da linha de `messages`. */
import type { MessageStatusEvent } from "./webhook";

/** A coluna que a guarda de uma vez só precisa ver antes do UPDATE. */
export type CarimbosAnteriores = { delivered_at?: string | null };

export function statusUpdate(
  e: MessageStatusEvent,
  now: string,
  anterior: CarimbosAnteriores = {},
): Record<string, unknown> {
  const update: Record<string, unknown> = {
    status: e.status === "failed" ? "failed" : "sent",
    updated_at: now,
  };

  // `read` implica entregue — a Meta não manda `delivered` garantido antes.
  // Mas a hora da entrega não é reescrita:
  if ((e.status === "delivered" || e.status === "read") && !anterior.delivered_at) {
    update.delivered_at = now;
  }
  if (e.status === "read") update.read_at = now;

  if (e.status === "failed") {
    // `error_code` é texto no banco (o canal não-oficial grava rótulos ali).
    update.error_code = e.errorCode === null ? null : String(e.errorCode);
    update.error_message = e.errorTitle;
  }

  return update;
}
