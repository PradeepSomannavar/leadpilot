/** The `:id` path validation, once. */
import { fail } from "@/lib/api/wrappers";

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Returns the error response when the id isn't a uuid; `null` when it's fine. */
export function validateRouteId(id: string, requestId: string): Response | null {
  return UUID_RX.test(id) ? null : fail("invalid_request", "invalid id.", 400, { requestId });
}
