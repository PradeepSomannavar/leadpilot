/** Detecção de DUPLICATA PRÓXIMA de conteúdo — puro, sem I/O, sem dependência. */

/** Zero-width e BOM — invisíveis, mas quebram a igualdade ingênua. */
const INVISIVEIS = /[\u200B\u200C\u200D\uFEFF]/g;

/**
 * Normaliza um corpo para comparação: NFC, remove invisíveis, colapsa qualquer
 * sequência de espaço em um espaço só, trim, caixa baixa.
 */
export function normalizarParaComparacao(body: string): string {
  return body
    .normalize('NFC')
    .replace(INVISIVEIS, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Multicontagem de bigramas de código-fonte (Array.from respeita pontos de código). */
function bigramas(s: string): Map<string, number> {
  const chars = Array.from(s);
  const m = new Map<string, number>();
  for (let i = 0; i < chars.length - 1; i++) {
    const g = chars[i]! + chars[i + 1]!;
    m.set(g, (m.get(g) ?? 0) + 1);
  }
  return m;
}

/**
 * Coeficiente de Dice sobre bigramas: 2 * interseção / (|A| + |B|), com
 * interseção contada por multicontagem (min por bigrama).
 */
export function similaridadeDice(a: string, b: string): number {
  if (a === b) return 1;
  const charsA = Array.from(a);
  const charsB = Array.from(b);
  if (charsA.length < 2 || charsB.length < 2) return 0;
  const A = bigramas(a);
  const B = bigramas(b);
  let interseccao = 0;
  for (const [g, ca] of A) {
    const cb = B.get(g);
    if (cb !== undefined) interseccao += Math.min(ca, cb);
  }
  let totalA = 0;
  for (const v of A.values()) totalA += v;
  let totalB = 0;
  for (const v of B.values()) totalB += v;
  return (2 * interseccao) / (totalA + totalB);
}

/** Limiar padrão: quase-idêntico. Abaixo disso é redação distinta — passa. */
export const LIMIAR_DUPLICADO_PROXIMO = 0.9;

/**
 * Negação em PT-BR (após normalização: caixa baixa, espaços colapsados).
 * Lista fechada e curta de propósito:
 */
const NEGACOES = /\bn[ãa]o\b|\bnem\b|\bnunca\b|\bjamais\b/;

/** Os números do texto, na ordem em que aparecem ("às 9:00, R$ 1.250" → "9 00 1 250"). */
function numeros(texto: string): string {
  return (texto.match(/\d+/g) ?? []).join(' ');
}

/**
 * `true` quando a diferença entre os dois textos carrega INFORMAÇÃO NOVA e não
 * é mais repetição — a régua não suprime (revisão do #2996, item 3):
 */
export function mudaInformacao(candidato: string, jaEnviado: string): boolean {
  const temNegC = NEGACOES.test(candidato);
  const temNegE = NEGACOES.test(jaEnviado);
  if (temNegC !== temNegE) return true;
  return numeros(candidato) !== numeros(jaEnviado);
}

/**
 * `true` quando `candidato` é duplicata (igual normalizada) ou duplicata próxima
 * (semelhança >= `limiar`) de `jaEnviado`.
 */
export function ehDuplicadoOuProximo(
  candidato: string,
  jaEnviado: string,
  limiar: number = LIMIAR_DUPLICADO_PROXIMO,
): boolean {
  const c = normalizarParaComparacao(candidato);
  const e = normalizarParaComparacao(jaEnviado);
  if (c === e) return c.length > 0;
  if (c.length < 2 || e.length < 2) return false;
  if (similaridadeDice(c, e) < limiar) return false;
  return !mudaInformacao(c, e);
}

/**
 * Primeiro corpo de `jaEnviados` do qual `candidato` é duplicata (ou `null`).
 * Ordem = ordem de envio;
 */
export function encontraDuplicado(
  candidato: string,
  jaEnviados: readonly string[],
  limiar: number = LIMIAR_DUPLICADO_PROXIMO,
): string | null {
  for (const previo of jaEnviados) {
    if (ehDuplicadoOuProximo(candidato, previo, limiar)) return previo;
  }
  return null;
}

/** A trava de envio do turno — memória durável + reserva EM VOO (#2996, item 6). */
export interface TravaDeDuplicata {
  checar(candidato: string): string | null;
  reservar(candidato: string): void;
  promover(candidato: string): void;
  liberar(candidato: string): void;
  /** Semeia a memória durável com o histórico do banco (janela desde a última inbound). */
  semear(corpos: readonly string[]): void;
  aceitos(): readonly string[];
  emVoo(): readonly string[];
}

export function criarTravaDeDuplicata(
  limiar: number = LIMIAR_DUPLICADO_PROXIMO,
): TravaDeDuplicata {
  const aceitos: string[] = [];
  const emVoo: string[] = [];
  return {
    checar: (candidato) => encontraDuplicado(candidato, [...aceitos, ...emVoo], limiar),
    reservar: (candidato) => {
      emVoo.push(candidato);
    },
    promover: (candidato) => {
      const i = emVoo.indexOf(candidato);
      if (i >= 0) emVoo.splice(i, 1);
      if (!aceitos.includes(candidato)) aceitos.push(candidato);
    },
    liberar: (candidato) => {
      const i = emVoo.indexOf(candidato);
      if (i >= 0) emVoo.splice(i, 1);
    },
    semear: (corpos) => {
      for (const c of corpos) if (!aceitos.includes(c)) aceitos.push(c);
    },
    aceitos: () => [...aceitos],
    emVoo: () => [...emVoo],
  };
}
