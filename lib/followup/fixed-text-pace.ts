import type { SpacingDecision } from "@/lib/agent-engine/pacing/ledger-supabase";

/** O FREIO ANTI-BAN DO TEXTO FIXO DO FLUXO. */


export interface PacingDeferral {

  until: Date;

  reason: "daily_cap" | "pacing_throttle";
}

export function pacingDeferral(decision: SpacingDecision): PacingDeferral | null {
  if (decision.liberado) return null;
  return {
    until: decision.liberaEm,
    reason: decision.motivo === "teto_diario" ? "daily_cap" : "pacing_throttle",
  };
}
