import type { DecisaoDeEspacamento } from "@/lib/agent-engine/pacing/ledger-supabase";

/** O FREIO ANTI-BAN DO TEXTO FIXO DO FLUXO. */

/** O que o caminho de texto fixo faz com o veredito do ritmo. `null` = pode enviar agora. */
export interface AdiamentoPorRitmo {
  /** Instante da liberação — vira `run_after` do job e `until` do enrollment. */
  until: Date;
  /**
   * `daily_cap` (o teto, de warm-up ou do CRM) ou `pacing_throttle` (o
   * espaçamento entre mensagens do mesmo número).
   */
  reason: "daily_cap" | "pacing_throttle";
}

export function adiamentoPorRitmo(decisao: DecisaoDeEspacamento): AdiamentoPorRitmo | null {
  if (decisao.liberado) return null;
  return {
    until: decisao.liberaEm,
    reason: decisao.motivo === "teto_diario" ? "daily_cap" : "pacing_throttle",
  };
}
