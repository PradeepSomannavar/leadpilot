


const INVISIBLE = /[\u200B\u200C\u200D\uFEFF]/g;


export function normalizarParaComparacao(body: string): string {
  return body
    .normalize('NFC')
    .replace(INVISIBLE, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}


function bigrams(s: string): Map<string, number> {
  const chars = Array.from(s);
  const m = new Map<string, number>();
  for (let i = 0; i < chars.length - 1; i++) {
    const g = chars[i]! + chars[i + 1]!;
    m.set(g, (m.get(g) ?? 0) + 1);
  }
  return m;
}


export function similaridadeDice(a: string, b: string): number {
  if (a === b) return 1;
  const charsA = Array.from(a);
  const charsB = Array.from(b);
  if (charsA.length < 2 || charsB.length < 2) return 0;
  const A = bigrams(a);
  const B = bigrams(b);
  let intersection = 0;
  for (const [g, ca] of A) {
    const cb = B.get(g);
    if (cb !== undefined) intersection += Math.min(ca, cb);
  }
  let totalA = 0;
  for (const v of A.values()) totalA += v;
  let totalB = 0;
  for (const v of B.values()) totalB += v;
  return (2 * intersection) / (totalA + totalB);
}


export const LIMIAR_DUPLICADO_PROXIMO = 0.9;


const NEGATIONS = /\bn[ãa]o\b|\bnem\b|\bnunca\b|\bjamais\b/;


function numbers(text: string): string {
  return (text.match(/\d+/g) ?? []).join(' ');
}


export function mudaInformacao(candidate: string, alreadySent: string): boolean {
  const hasDealC = NEGATIONS.test(candidate);
  const hasDealAnd = NEGATIONS.test(alreadySent);
  if (hasDealC !== hasDealAnd) return true;
  return numbers(candidate) !== numbers(alreadySent);
}


export function ehDuplicadoOuProximo(
  candidateLocal: string,
  alreadySentLocal: string,
  threshold: number = LIMIAR_DUPLICADO_PROXIMO,
): boolean {
  const c = normalizarParaComparacao(candidateLocal);
  const e = normalizarParaComparacao(alreadySentLocal);
  if (c === e) return c.length > 0;
  if (c.length < 2 || e.length < 2) return false;
  if (similaridadeDice(c, e) < threshold) return false;
  return !mudaInformacao(c, e);
}


export function encontraDuplicado(
  candidateLocal2: string,
  alreadySentLocal2: readonly string[],
  thresholdLocal: number = LIMIAR_DUPLICADO_PROXIMO,
): string | null {
  for (const previous of alreadySentLocal2) {
    if (ehDuplicadoOuProximo(candidateLocal2, previous, thresholdLocal)) return previous;
  }
  return null;
}


export interface TravaDeDuplicata {
  checar(candidateLocal3: string): string | null;
  reservar(candidateLocal4: string): void;
  promover(candidateLocal5: string): void;
  liberar(candidateLocal6: string): void;

  semear(bodies: readonly string[]): void;
  aceitos(): readonly string[];
  emVoo(): readonly string[];
}

export function criarTravaDeDuplicata(
  thresholdLocal2: number = LIMIAR_DUPLICADO_PROXIMO,
): TravaDeDuplicata {
  const accepted: string[] = [];
  const inFlight: string[] = [];
  return {
    checar: (candidateLocal7) => encontraDuplicado(candidateLocal7, [...accepted, ...inFlight], thresholdLocal2),
    reservar: (candidateLocal8) => {
      inFlight.push(candidateLocal8);
    },
    promover: (candidateLocal9) => {
      const i = inFlight.indexOf(candidateLocal9);
      if (i >= 0) inFlight.splice(i, 1);
      if (!accepted.includes(candidateLocal9)) accepted.push(candidateLocal9);
    },
    liberar: (candidateLocal10) => {
      const i = inFlight.indexOf(candidateLocal10);
      if (i >= 0) inFlight.splice(i, 1);
    },
    semear: (bodiesLocal) => {
      for (const c of bodiesLocal) if (!accepted.includes(c)) accepted.push(c);
    },
    aceitos: () => [...accepted],
    emVoo: () => [...inFlight],
  };
}
