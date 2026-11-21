/** Campanha de texto em vários balões (migration 0765, PR #3329). */
import { splitForSend } from "@/lib/agent-engine/agent/split-message";

export const MAX_BALOES_POR_DESTINATARIO = 3;

/**
 * Os balões de um destinatário. Desligado (ou modelo aprovado, que quem chama
 * passa como `dividir = false`) é sempre um balão só, com o corpo intacto. …
 */
export function baloesDaCampanha(
  corpo: string,
  dividir: boolean,
  maxBaloes: number = MAX_BALOES_POR_DESTINATARIO,
): string[] {
  if (!dividir) return [corpo];
  const baloes = splitForSend(corpo, true, Number.POSITIVE_INFINITY, maxBaloes);
  return baloes.length > 0 ? baloes : [corpo];
}

/** A pausa entre balões: o espaçamento anti-ban do número (throttle + jitter), nunca o intervalo da campanha. */
export function pausaEntreBaloes(
  knobs: { throttleMs: number; jitterMaxMs: number },
  rng: () => number = Math.random,
): number {
  return knobs.throttleMs + Math.floor(rng() * knobs.jitterMaxMs);
}

/**
 * Envia os balões em ordem. Cada balão enviado passa por `registrar`, com o
 * índice (o `recordSend` da rodada:
 */
export async function enviarEmBaloes<T extends { status?: string }>(
  baloes: readonly string[],
  passos: {
    enviar: (corpo: string, indice: number) => Promise<T>;
    registrar?: (indice: number) => Promise<void>;
    esperar: () => Promise<void>;
  },
): Promise<{ primeira: T; desfecho: T; indiceDoDesfecho: number }> {
  let primeira: T | undefined;
  let desfecho: T | undefined;
  let indice = 0;
  for (; indice < baloes.length; indice++) {
    if (indice > 0) await passos.esperar();
    desfecho = await passos.enviar(baloes[indice]!, indice);
    primeira ??= desfecho;
    await passos.registrar?.(indice);
    if (desfecho.status === "failed") break;
  }
  return { primeira: primeira!, desfecho: desfecho!, indiceDoDesfecho: Math.min(indice, baloes.length - 1) };
}
