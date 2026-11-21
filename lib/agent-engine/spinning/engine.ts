/** Gate de spinning anti-template-idêntico (F2-12; blueprint 5.2) — decisão PURA: */
import { createHash } from 'node:crypto';

import type { SpinningKnobs } from './defaults';

/** Linha da janela — a copy já normalizada e seu hash (o store guarda ambos). */
export interface RecentCopy {
  normalizedText: string;
  normalizedHash: string;
}

export interface SpinningInput {
  /** Corpo CRU da mensagem que o modelo quer enviar (normalizado aqui dentro). */
  candidate: string;
  /** Últimas N copies do número (a ordem é irrelevante — só a contagem de matches importa). */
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

/** QUANTAS cópias da janela a candidata repete — a MEDIDA que o gate aplica. */
export function colisoesNaJanela(input: SpinningInput): number {
  const { knobs } = input;
  const normalized = normalizeCopy(input.candidate);

  // Allowlist: curtas utilitárias e padrões isentos (ex.: link de pagamento)
  // NUNCA são vetadas — repeti-las é legítimo, não é blast de template.
  if (isAllowlisted(normalized, knobs)) return 0;

  // windowSize também é knob AQUI (o store já lê com LIMIT windowSize; o slice é
  // defesa em profundidade e torna a janela um knob provável no pure layer).
  const window = input.window.slice(0, knobs.windowSize);
  const candHash = hashNormalized(normalized);
  const candTokens = tokens(normalized);

  let matchCount = 0;
  for (const copy of window) {
    if (copy.normalizedHash === candHash) {
      matchCount += 1; // idêntica exata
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
  const matchCount = colisoesNaJanela(input);

  if (matchCount >= knobs.repetitionThreshold) {
    // windowSize também é knob AQUI (o store já lê com LIMIT windowSize; o slice é
    // defesa em profundidade e torna a janela um knob provável no pure layer).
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
      // Padrão inválido do operador: falha FECHADO (não isenta) — anti-ban prefere
      // vetar de mais a liberar um blast por causa de um regex mal escrito.
      continue;
    }
    if (re.test(normalized)) return true;
  }
  return false;
}

/** Conjunto de palavras do normalizado (whitespace já colapsado a espaço único). */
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
