/** A janela de atendimento de 24 horas — **derivada**, nunca guardada. */

/** Largura da janela imposta pela Meta. Constante nomeada: número solto vira mistério. */
export const WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Milissegundos restantes de janela. `0` quando fechada — **nunca negativo**, para
 * que o chamador possa somar/comparar sem tratar sinal.
 */
export function windowRemainingMs(now: Date, lastInboundAt: Date | null): number {
  if (!lastInboundAt) return 0;
  const decorrido = now.getTime() - lastInboundAt.getTime();
  // `max(0, …)` fecha embaixo (nunca negativo) e `min(…, WINDOW_MS)` fecha em cima
  // (carimbo no futuro não estende).
  return Math.max(0, Math.min(WINDOW_MS - decorrido, WINDOW_MS));
}

/** A janela está aberta? Borda **exclusiva**: em 24h exatas já fechou. */
export function isWindowOpen(now: Date, lastInboundAt: Date | null): boolean {
  return windowRemainingMs(now, lastInboundAt) > 0;
}
