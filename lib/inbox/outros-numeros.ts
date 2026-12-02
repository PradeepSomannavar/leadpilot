import { transportaMensagem } from "@/lib/channels/capabilities";


export interface SessaoDeNumero {
  id: string;
  provider?: string;
  status: string;
  phone_number: string | null;
  display_name: string | null;
}

export type OutroNumero<S extends SessaoDeNumero = SessaoDeNumero> = S & { conectado: boolean };


const CONNECTED = "WORKING";


export function outrosNumerosDoContato<S extends SessaoDeNumero>(
  sessions: readonly S[] | undefined,
  sessionCurrentId: string,
): OutroNumero<S>[] {
  return (sessions ?? [])
    .filter((s) => s.id !== sessionCurrentId && !!s.phone_number && transportaMensagem(s.provider))
    .map((s) => ({ ...s, conectado: s.status === CONNECTED }));
}


export function numeroForaDoArComSaida(
  sessions: readonly SessaoDeNumero[] | undefined,
  sessionCurrentId: string,
): boolean {
  const current = sessions?.find((s) => s.id === sessionCurrentId);
  if (!current || !current.phone_number || current.status === CONNECTED) return false;
  return outrosNumerosDoContato(sessions, sessionCurrentId).some((n) => n.conectado);
}
