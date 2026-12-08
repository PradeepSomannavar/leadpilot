
export type ScoreBand = "frio" | "morno" | "quente";


export const SCORE_BAND_LABELS = {
  frio: "Cold",
  morno: "Warm",
  quente: "Hot",
} as const satisfies Record<ScoreBand, string>;


export const HOT_THRESHOLD = 70;
export const WARM_THRESHOLD = 40;

export const BANDA = 5;


export const BAND_LIMITS = {
  quente: { min: HOT_THRESHOLD - BANDA, max: 100 },
  morno: { min: WARM_THRESHOLD - BANDA, max: HOT_THRESHOLD + BANDA },
  frio: { min: 0, max: WARM_THRESHOLD + BANDA },
} as const satisfies Record<ScoreBand, { min: number; max: number }>;


function rawBand(score: number): ScoreBand {
  if (score >= HOT_THRESHOLD) return "quente";
  if (score >= WARM_THRESHOLD) return "morno";
  return "frio";
}



const LADDER: readonly ScoreBand[] = ["frio", "morno", "quente"] as const;
const ORDER: Record<ScoreBand, number> = { frio: 0, morno: 1, quente: 2 };


const THRESHOLD_OF: Record<ScoreBand, number> = {
  quente: HOT_THRESHOLD,
  morno: WARM_THRESHOLD,
  frio: 0,
};


export function resolveBand(score: number, previous: ScoreBand | null): ScoreBand {
  if (previous === null) return rawBand(score);

  let current = previous;

  while (ORDER[current] < LADDER.length - 1) {
    const above = LADDER[ORDER[current] + 1]!;
    if (score < THRESHOLD_OF[above] + BANDA) break;
    current = above;
  }

  while (ORDER[current] > 0) {
    if (score > THRESHOLD_OF[current] - BANDA) break;
    current = LADDER[ORDER[current] - 1]!;
  }
  return current;
}


export function bandLabel(
  band: ScoreBand,
  t: (text: string) => string = (text) => text,
): string {
  return t(SCORE_BAND_LABELS[band]);
}
