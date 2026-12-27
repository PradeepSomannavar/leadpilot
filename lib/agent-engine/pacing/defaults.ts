


export interface WarmupStep {
  minAgeDays: number;
  cap: number | null;
}

export interface PacingKnobs {

  throttleMs: number;

  jitterMaxMs: number;

  atrasoNotarMs: number;

  msPorCaractere: number;

  atrasoMinimoMs: number;

  atrasoMaximoMs: number;

  windowStartHour: number;
  windowEndHour: number;

  respostaStartHour: number;
  respostaEndHour: number;

  allowSunday: boolean;

  prospeccaoDias: number[];

  timezone: string;

  warmupDailyCaps: WarmupStep[];
}


export const KNOB_BOUNDS = {

  intervalMaxMs: 600_000,

  msPorCaractereMax: 200,

  atrasoMaximoMsMax: 60_000,

  hourLastStart: 23,

  hourEnd: 24,
} as const;

export const PACING_DEFAULTS: PacingKnobs = {
  throttleMs: 1200, // 1 msg / 1,2s
  jitterMaxMs: 800,

  atrasoNotarMs: 900,
  msPorCaractere: 22,
  atrasoMinimoMs: 1200,
  atrasoMaximoMs: 7500,
  windowStartHour: 7,
  windowEndHour: 22,


  respostaStartHour: 7,
  respostaEndHour: 22,
  allowSunday: true,


  prospeccaoDias: [0, 1, 2, 3, 4, 5, 6],
  timezone: 'America/Sao_Paulo',


  warmupDailyCaps: [
    { minAgeDays: 0, cap: 20 },
    { minAgeDays: 4, cap: 50 },
    { minAgeDays: 8, cap: 100 },
    { minAgeDays: 15, cap: 200 },
    { minAgeDays: 31, cap: null },
  ],
};
