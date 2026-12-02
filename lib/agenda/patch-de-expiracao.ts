export function patchDeExpiracao(now: Date) {
  return {
    status: "cancelled" as const,
    cancelled_at: now.toISOString(),
    cancellation_reason: "Request expired: nobody confirmed within the deadline.",
  };
}
