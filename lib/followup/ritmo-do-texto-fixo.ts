import type { DecisaoDeEspacamento } from "@/lib/agent-engine/pacing/ledger-supabase";

/** O FREIO ANTI-BAN DO TEXTO FIXO DO FLUXO. */


export interface AdiamentoPorRitmo {

  until: Date;

  reason: "daily_cap" | "pacing_throttle";
}

export function adiamentoPorRitmo(decision: DecisaoDeEspacamento): AdiamentoPorRitmo | null {
  if (decision.liberado) return null;
  return {
    until: decision.liberaEm,
    reason: decision.motivo === "teto_diario" ? "daily_cap" : "pacing_throttle",
  };
}
