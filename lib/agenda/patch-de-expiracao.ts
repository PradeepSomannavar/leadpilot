/** O que o cron `agenda-expira-pendentes` grava ao liberar um pedido que ninguém decidiu. */
export function patchDeExpiracao(agora: Date) {
  return {
    status: "cancelled" as const,
    cancelled_at: agora.toISOString(),
    cancellation_reason: "Request expired: nobody confirmed within the deadline.",
  };
}
