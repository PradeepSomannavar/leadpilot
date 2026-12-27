
import { createHash } from 'node:crypto';

import type { SpinningKnobs } from './defaults';


export interface RecentCopy {
  normalizedText: string;
  normalizedHash: string;
}

export interface SpinningInput {

  candidate: string;

  window: RecentCopy[];
  knobs: SpinningKnobs;
}

export type SpinningDecision =
  | { allow: true }
  | { allow: false; code: 'mass_identical'; matchCount: number; reason: string };

export function normalizeCopy(text: string): string {
  return text.toLowerCase().replace(/https:\/\/meet\.google\.com\/[a-z0-9-]+\/?/g, '[meet-link]').replace(/\s+/g, ' ').trim();
}

export function hashNormalized(normalized: string): string {
  return createHash('sha256').update(normalized).digest('hex');
}


export function collisionsInWindow(input: SpinningInput): number {
  const { knobs } = input;
  const normalized = normalizeCopy(input.candidate);



  if (isAllowlisted(normalized, knobs)) return 0;



  const window = input.window.slice(0, knobs.windowSize);
  const candHash = hashNormalized(normalized);
  const candTokens = tokens(normalized);

  let matchCount = 0;
  for (const copy of window) {
    if (copy.normalizedHash === candHash) {
      matchCount += 1;
      continue;
    }
    if (jaccard(candTokens, tokens(copy.normalizedText)) >= knobs.similarityThreshold) {
      matchCount += 1; // quase-idêntica (spin superficial)
    }
  }
  return matchCount;
}

export function decideSpinning(input: SpinningInput): SpinningDecision {
  const { knobs } = input;
  const matchCount = collisionsInWindow(input);

  if (matchCount >= knobs.repetitionThreshold) {


    const window = input.window.slice(0, knobs.windowSize);
    return {
      allow: false,
      code: 'mass_identical',
      matchCount,
      reason:
        `copy repeated in bulk: ${matchCount} identical or near-identical send(s) in this number's last ${window.length} messages. An identical template in bulk is a ban trigger — vary the text (personalize with the lead's context, reorder, change the opening) before resending.`,
    };
  }
  return { allow: true };
}

function isAllowlisted(normalized: string, knobs: SpinningKnobs): boolean {
  if (normalized.length <= knobs.allowlistMaxLength) return true;
  for (const pattern of knobs.allowlistPatterns) {
    let re: RegExp;
    try {
      re = new RegExp(pattern, 'i');
    } catch {


      continue;
    }
    if (re.test(normalized)) return true;
  }
  return false;
}


function tokens(s: string): Set<string> {
  return new Set(s.split(' ').filter((t) => t.length > 0));
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let inter = 0;
  for (const g of a) if (b.has(g)) inter += 1;
  const union = a.size + b.size - inter;
  return union === 0 ? 1 : inter / union;
}
