import { transportaMensagem } from "@/lib/channels/capabilities";

/** O mínimo de `channel_sessions` que a regra lê — o que a listagem já devolve. */
export interface SessaoDeNumero {
  id: string;
  provider?: string;
  status: string;
  phone_number: string | null;
  display_name: string | null;
}

export type OutroNumero<S extends SessaoDeNumero = SessaoDeNumero> = S & { conectado: boolean };

/** O único estado em que o número entrega agora. O resto é conectando, caído ou parado. */
const CONECTADO = "WORKING";

/** Números por onde o MESMO contato pode ser atendido, fora o da conversa. */
export function outrosNumerosDoContato<S extends SessaoDeNumero>(
  sessoes: readonly S[] | undefined,
  sessaoAtualId: string,
): OutroNumero<S>[] {
  return (sessoes ?? [])
    .filter((s) => s.id !== sessaoAtualId && !!s.phone_number && transportaMensagem(s.provider))
    .map((s) => ({ ...s, conectado: s.status === CONECTADO }));
}

/**
 * A faixa "responder por outro número" aparece quando as duas coisas valem: o
 * número desta conversa não entrega agora, e existe outro que entrega.
 */
export function numeroForaDoArComSaida(
  sessoes: readonly SessaoDeNumero[] | undefined,
  sessaoAtualId: string,
): boolean {
  const atual = sessoes?.find((s) => s.id === sessaoAtualId);
  if (!atual || !atual.phone_number || atual.status === CONECTADO) return false;
  return outrosNumerosDoContato(sessoes, sessaoAtualId).some((n) => n.conectado);
}
