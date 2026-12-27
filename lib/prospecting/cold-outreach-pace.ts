import type { PacingKnobs } from "@/lib/agent-engine/pacing/defaults";
import { warmupCapFor } from "@/lib/agent-engine/pacing/engine";


export const COLD_OUTREACH_FACTOR = 4;

export function coldOutreachDailyCap(knobs: PacingKnobs, ageDays: number): number | null {
  const steps = knobs.warmupDailyCaps;
  if (!Array.isArray(steps) || steps.length === 0) return 1;

  const capOfMatches = warmupCapFor(ageDays, steps);
  if (capOfMatches === null) return null;
  return Math.max(1, Math.floor(capOfMatches / COLD_OUTREACH_FACTOR));
}

export function nextColdOutreachSend(
  now: Date,
  intervalMinutes: number,
  knobs: PacingKnobs,
  rng: () => number = Math.random,
): Date {
  const base = intervalMinutes * 60_000;
  const jitter = Math.floor(rng() * (knobs.jitterMaxMs + 1));
  return new Date(now.getTime() + base + jitter);
}
