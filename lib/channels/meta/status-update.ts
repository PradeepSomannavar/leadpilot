import type { MessageStatusEvent } from "./webhook";

export type CarimbosAnteriores = { delivered_at?: string | null };

export function statusUpdate(
  e: MessageStatusEvent,
  now: string,
  previous: CarimbosAnteriores = {},
): Record<string, unknown> {
  const update: Record<string, unknown> = {
    status: e.status === "failed" ? "failed" : "sent",
    updated_at: now,
  };

  if ((e.status === "delivered" || e.status === "read") && !previous.delivered_at) {
    update.delivered_at = now;
  }
  if (e.status === "read") update.read_at = now;

  if (e.status === "failed") {
    update.error_code = e.errorCode === null ? null : String(e.errorCode);
    update.error_message = e.errorTitle;
  }

  return update;
}
