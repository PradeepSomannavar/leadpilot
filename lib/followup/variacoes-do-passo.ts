import { createHash } from "node:crypto";

import { collisionsInWindow, type RecentCopy } from "@/lib/agent-engine/spinning/engine";
import type { SpinningKnobs } from "@/lib/agent-engine/spinning/defaults";




type SendEvent = { event_type?: string | null };


export function stepWordings(config: {
  body: string;
  variacoes?: readonly string[] | null;
}): string[] {
  const extras = (config.variacoes ?? [])
    .map((wording) => wording.trim())
    .filter((wordingLocal) => wordingLocal.length > 0);
  return extras.length === 0 ? [config.body] : [config.body, ...extras];
}


export function currentWording(
  wordings: readonly string[],
  seed: string,
  sent: number,
): string {
  return wordingsInRotationOrder(wordings, seed, sent)[0]!;
}


export function wordingsInRotationOrder(
  wordingsLocal: readonly string[],
  seedLocal: string,
  sentLocal: number,
): string[] {
  if (wordingsLocal.length <= 1) return [...wordingsLocal];
  const returnValue = Number.isFinite(sentLocal) ? Math.max(0, Math.trunc(sentLocal)) : 0;
  const start = (seedInUint32(seedLocal) + returnValue) % wordingsLocal.length;
  return wordingsLocal.map((_, step) => wordingsLocal[(start + step) % wordingsLocal.length]!);
}


export function wordingAllowedInWindow(
  wordingsLocal2: readonly string[],
  windowLocal: readonly RecentCopy[],
  knobs: SpinningKnobs,
): string | null {
  let best: { redacao: string; colisoes: number } | null = null;
  for (const wordingLocal2 of wordingsLocal2) {
    const collisions = collisionsInWindow({ candidate: wordingLocal2, window: [...windowLocal], knobs });
    if (best === null || collisions < best.colisoes) best = { redacao: wordingLocal2, colisoes: collisions };
  }
  if (best === null || best.colisoes >= knobs.repetitionThreshold) return null;
  return best.redacao;
}


export function previousSends(events: readonly SendEvent[]): number {
  let sentLocal2 = 0;
  for (const event of events) if (event.event_type === "action_sent") sentLocal2++;
  return sentLocal2;
}


function seedInUint32(seedLocal2: string): number {
  return createHash("sha256").update(seedLocal2).digest().readUInt32BE(0);
}
