/**
 * Defaults CONSERVADORES do motor anti-ban (F2-11) — a FONTE ÚNICA dos números
 * de pacing do daemon (blueprint 5.2:
 */

/** Degrau de warm-up: a partir de `minAgeDays` de idade do número vale `cap` envios/dia; `cap: null` = formado (sem cap de warm-up — resta só o limite do CRM). */
export interface WarmupStep {
  minAgeDays: number;
  cap: number | null;
}

export interface PacingKnobs {
  /** Intervalo mínimo entre envios do MESMO número (ms). */
  throttleMs: number;
  /** Teto do jitter randômico somado ao throttle e ao next_allowed_at (ms) — intervalo fixo é assinatura de bot. */
  jitterMaxMs: number;
  /**
   * Parcela FIXA do atraso humano antes da 1ª bolha (ms): ver a notificação,
   * abrir a conversa, ler o que o cliente escreveu.
   */
  atrasoNotarMs: number;
  /** Taxa de digitação do atraso humano (ms por caractere) — default 22ms ≈ 45 c/s. NULL = default. */
  msPorCaractere: number;
  /** Piso do atraso humano (ms) — abaixo dele o atraso não significa nada. NULL = default. */
  atrasoMinimoMs: number;
  /** Teto do atraso humano (ms) — acima dele o silêncio lê como queda. NULL = default. */
  atrasoMaximoMs: number;
  /**
   * Janela horária de DISPARO [start, end) na hora local do tenant — vale para o
   * disparo em massa (`lib/prospecting/worker.ts`) e para a retomada de conversa …
   */
  windowStartHour: number;
  windowEndHour: number;
  /** Janela horária da RESPOSTA do agente [start, end), na mesma hora local. */
  respostaStartHour: number;
  respostaEndHour: number;
  /**
   * Enviar aos domingos. **Ligado por default** — a janela horária cala à noite,
   * e o domingo inteiro mudo era cortesia demais:
   */
  allowSunday: boolean;
  /**
   * Dias da semana em que a PROSPECÇÃO pode abordar (0=domingo … 6=sábado,
   * convenção `getDay`).
   */
  prospeccaoDias: number[];
  /** IANA timezone do tenant — a janela é avaliada NELA. */
  timezone: string;
  /** Degraus de warm-up ordenados por minAgeDays crescente (o primeiro cobre idade 0). */
  warmupDailyCaps: WarmupStep[];
}

/**
 * Limites de SANIDADE da edição de knobs no Console (FU-14) — validação de entrada do
 * operador, não defaults de comportamento.
 */
export const KNOB_BOUNDS = {
  /** teto de intervalo/jitter aceito na UI (ms). */
  intervalMaxMs: 600_000,
  /** teto de ms_por_caractere aceito na UI (ms) — 202ms ≈ 5 c/s é absurdamente lento; nada real precisa de mais. */
  msPorCaractereMax: 200,
  /** teto do atraso máximo aceito na UI (ms) — o piso é o default do anti-ban (1200). */
  atrasoMaximoMsMax: 60_000,
  /** maior hora aceita como INÍCIO de janela (fim vai até 24). */
  hourLastStart: 23,
  /** fim de janela é exclusivo e pode chegar à meia-noite seguinte. */
  hourEnd: 24,
} as const;

export const PACING_DEFAULTS: PacingKnobs = {
  throttleMs: 1200, // 1 msg / 1,2s
  jitterMaxMs: 800,
  // Números do atraso humano antes da 1ª bolha (atraso-humano.ts).
  atrasoNotarMs: 900,
  msPorCaractere: 22,
  atrasoMinimoMs: 1200,
  atrasoMaximoMs: 7500,
  windowStartHour: 7, // janela 7h-22h
  windowEndHour: 22,
  // Espelha a janela de disparo: quem nunca gravou as colunas `resposta_*`
  // continua com o comportamento de sempre (a resposta espera fora da janela). …
  respostaStartHour: 7,
  respostaEndHour: 22,
  allowSunday: true,
  // Todos os dias = o comportamento de antes (o default do `allowSunday` também
  // é ligado).
  prospeccaoDias: [0, 1, 2, 3, 4, 5, 6],
  timezone: 'America/Sao_Paulo',
  // Número sem linha em channel_knobs é tratado como idade 0 (o degrau mais
  // conservador) até alguém registrar number_activated_at.
  warmupDailyCaps: [
    { minAgeDays: 0, cap: 20 },
    { minAgeDays: 4, cap: 50 },
    { minAgeDays: 8, cap: 100 },
    { minAgeDays: 15, cap: 200 },
    { minAgeDays: 31, cap: null },
  ],
};
