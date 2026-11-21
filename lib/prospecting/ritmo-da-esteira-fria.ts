import type { PacingKnobs } from "@/lib/agent-engine/pacing/defaults";
import { warmupCapFor } from "@/lib/agent-engine/pacing/engine";

/** O RITMO DA ESTEIRA FRIA É MAIS LENTO QUE O DA ESTEIRA DE RESPOSTA. */

/** A proporção entre as duas esteiras, fixada na doutrina pelo eixo do tempo. */
export const FATOR_DA_ESTEIRA_FRIA = 4;

/** Quantas abordagens frias este número pode fazer hoje. */
export function tetoDiarioDaEsteiraFria(knobs: PacingKnobs, ageDays: number): number | null {
  // FALHA FECHADO, como o motor da casa declara para o warm-up.
  const degraus = knobs.warmupDailyCaps;
  if (!Array.isArray(degraus) || degraus.length === 0) return 1;

  const capDaCasa = warmupCapFor(ageDays, degraus);
  if (capDaCasa === null) return null;
  // Piso de 1: um teto que arredonda para zero PARARIA a esteira em vez de
  // desacelerá-la, e uma campanha que nunca envia é um defeito diferente …
  return Math.max(1, Math.floor(capDaCasa / FATOR_DA_ESTEIRA_FRIA));
}

/** O intervalo até a próxima abordagem, com variação. */
export function proximoEnvioDaEsteiraFria(
  agora: Date,
  intervalMinutes: number,
  knobs: PacingKnobs,
  rng: () => number = Math.random,
): Date {
  const base = intervalMinutes * 60_000;
  const jitter = Math.floor(rng() * (knobs.jitterMaxMs + 1));
  return new Date(agora.getTime() + base + jitter);
}
