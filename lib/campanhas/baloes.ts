
import { splitForSend } from "@/lib/agent-engine/agent/split-message";

export const MAX_BUBBLES_PER_RECIPIENT = 3;


export function campaignBubbles(
  body: string,
  divide: boolean,
  maxBubbles: number = MAX_BUBBLES_PER_RECIPIENT,
): string[] {
  if (!divide) return [body];
  const bubbles = splitForSend(body, true, Number.POSITIVE_INFINITY, maxBubbles);
  return bubbles.length > 0 ? bubbles : [body];
}


export function pauseBetweenBubbles(
  knobs: { throttleMs: number; jitterMaxMs: number },
  rng: () => number = Math.random,
): number {
  return knobs.throttleMs + Math.floor(rng() * knobs.jitterMaxMs);
}


export async function sendInBubbles<T extends { status?: string }>(
  bubbles: readonly string[],
  steps: {
    enviar: (body: string, index: number) => Promise<T>;
    registrar?: (index: number) => Promise<void>;
    esperar: () => Promise<void>;
  },
): Promise<{ primeira: T; desfecho: T; indiceDoDesfecho: number }> {
  let first: T | undefined;
  let outcome: T | undefined;
  let index = 0;
  for (; index < bubbles.length; index++) {
    if (index > 0) await steps.esperar();
    outcome = await steps.enviar(bubbles[index]!, index);
    first ??= outcome;
    await steps.registrar?.(index);
    if (outcome.status === "failed") break;
  }
  return { primeira: first!, desfecho: outcome!, indiceDoDesfecho: Math.min(index, bubbles.length - 1) };
}
