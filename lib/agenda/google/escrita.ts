import { SUFIXO_ICAL_UID } from "./evento";
const PREFIX = SUFIXO_ICAL_UID.toLowerCase().replace(/[^a-v0-9]/g, "");
export function idDeEventoDoGoogle(appointmentId: string): string {
  const clean = appointmentId.toLowerCase().replace(/[^a-v0-9]/g, "");
  return `${PREFIX}${clean}`;
}

export function ehEventoNosso(externalEventId: string | null | undefined): boolean {
  return Boolean(externalEventId?.toLowerCase().startsWith(PREFIX));
}
