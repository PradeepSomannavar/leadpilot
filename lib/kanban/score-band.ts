/** A faixa do score, e a regra que a impede de piscar. */
export type ScoreBand = "frio" | "morno" | "quente";

/** Os rótulos, exaustivos por construção — `Record` fechado, não `<string, string>`. */
export const SCORE_BAND_LABELS = {
  frio: "Cold",
  morno: "Warm",
  quente: "Hot",
} as const satisfies Record<ScoreBand, string>;

/** Limiares de SUBIDA. Descer usa o mesmo número menos a banda morta. */
export const LIMIAR_QUENTE = 70;
export const LIMIAR_MORNO = 40;

/** Banda morta em pontos percentuais. */
export const BANDA = 5;

/** Os pisos/tetos ALCANÇÁVEIS de cada faixa, dada a histerese — a fonte única. */
export const FAIXA_LIMITES = {
  quente: { min: LIMIAR_QUENTE - BANDA, max: 100 },
  morno: { min: LIMIAR_MORNO - BANDA, max: LIMIAR_QUENTE + BANDA },
  frio: { min: 0, max: LIMIAR_MORNO + BANDA },
} as const satisfies Record<ScoreBand, { min: number; max: number }>;

/** A faixa que o score indicaria se não houvesse memória nenhuma. */
function faixaCrua(score: number): ScoreBand {
  if (score >= LIMIAR_QUENTE) return "quente";
  if (score >= LIMIAR_MORNO) return "morno";
  return "frio";
}

/** A faixa nova, dada a anterior — o coração da histerese. */
/** Da mais fria para a mais quente — a escada que a histerese sobe e desce. */
const ESCADA: readonly ScoreBand[] = ["frio", "morno", "quente"] as const;
const ORDEM: Record<ScoreBand, number> = { frio: 0, morno: 1, quente: 2 };

/** O limiar de ENTRADA de uma faixa — o mesmo por onde ela é abandonada. */
const LIMIAR_DE: Record<ScoreBand, number> = {
  quente: LIMIAR_QUENTE,
  morno: LIMIAR_MORNO,
  frio: 0,
};

/** A faixa nova, dada a anterior — UM DEGRAU POR VEZ. */
export function resolveBand(score: number, anterior: ScoreBand | null): ScoreBand {
  if (anterior === null) return faixaCrua(score);

  let atual = anterior;
  // Sobe enquanto a fronteira seguinte estiver confirmada (limiar + banda).
  while (ORDEM[atual] < ESCADA.length - 1) {
    const acima = ESCADA[ORDEM[atual] + 1]!;
    if (score < LIMIAR_DE[acima] + BANDA) break;
    atual = acima;
  }
  // Desce enquanto a SAÍDA da faixa atual estiver confirmada (limiar - banda).
  while (ORDEM[atual] > 0) {
    if (score > LIMIAR_DE[atual] - BANDA) break;
    atual = ESCADA[ORDEM[atual] - 1]!;
  }
  return atual;
}

/** Rótulo para exibir. Fechado: tipo novo sem rótulo não compila. */
export function bandLabel(
  band: ScoreBand,
  t: (texto: string) => string = (texto) => texto,
): string {
  return t(SCORE_BAND_LABELS[band]);
}
