import { ICAL_UID_SUFFIX } from "./event";
const PREFIX = ICAL_UID_SUFFIX.toLowerCase().replace(/[^a-v0-9]/g, "");
export function googleEventId(appointmentId: string): string {
  const clean = appointmentId.toLowerCase().replace(/[^a-v0-9]/g, "");
  return `${PREFIX}${clean}`;
}

export function isOurEvent(externalEventId: string | null | undefined): boolean {
  return Boolean(externalEventId?.toLowerCase().startsWith(PREFIX));
}
