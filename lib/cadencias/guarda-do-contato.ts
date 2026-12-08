
import { optedOutOfMarketing } from "@/lib/campanhas/elegibilidade";
export function restrictedContact(c: { is_anonymized?: boolean; is_blocked?: boolean; is_personal?: boolean; consent?: unknown }): boolean {
  return c.is_anonymized === true || c.is_blocked === true || c.is_personal === true || optedOutOfMarketing(c.consent);
}
