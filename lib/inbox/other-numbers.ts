import { carriesMessages } from "@/lib/channels/capabilities";


export interface NumberSession {
  id: string;
  provider?: string;
  status: string;
  phone_number: string | null;
  display_name: string | null;
}

export type OtherNumber<S extends NumberSession = NumberSession> = S & { conectado: boolean };


const CONNECTED = "WORKING";


export function contactOtherNumbers<S extends NumberSession>(
  sessions: readonly S[] | undefined,
  sessionCurrentId: string,
): OtherNumber<S>[] {
  return (sessions ?? [])
    .filter((s) => s.id !== sessionCurrentId && !!s.phone_number && carriesMessages(s.provider))
    .map((s) => ({ ...s, conectado: s.status === CONNECTED }));
}


export function offlineNumberWithAlternative(
  sessions: readonly NumberSession[] | undefined,
  sessionCurrentId: string,
): boolean {
  const current = sessions?.find((s) => s.id === sessionCurrentId);
  if (!current || !current.phone_number || current.status === CONNECTED) return false;
  return contactOtherNumbers(sessions, sessionCurrentId).some((n) => n.conectado);
}
