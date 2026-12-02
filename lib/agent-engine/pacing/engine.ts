
import type { PacingKnobs, WarmupStep } from './defaults';

export interface PacingState {

  lastSentAt: Date | null;

  sentToday: number;

  numberActivatedAt: Date | null;
}

export interface PacingInput {
  now: Date;
  knobs: PacingKnobs;
  state: PacingState;

  crmDailyLimit: number | null;

  banRisk?: boolean;

  resposta?: boolean;

  prospeccao?: boolean;

  rng?: () => number;
}

export type PacingVetoCode = 'outside_window' | 'warmup_cap' | 'daily_cap';

export type PacingDecision =
  | { allow: true; waitMs: number }
  | { allow: false; code: PacingVetoCode; nextAllowedAt: Date; reason: string };

const DAY_MS = 86_400_000;

export function decidePacing(input: PacingInput): PacingDecision {
  const { now, knobs, state, crmDailyLimit } = input;
  const rng = input.rng ?? Math.random;
  const banRisk = input.banRisk ?? true;
  const response = input.resposta ?? false;
  const prospecting = input.prospeccao ?? false;
  const wall = wallClock(now, knobs.timezone);


  const window = pacingWindow(knobs, prospecting ? false : response);
  const prospectingDays = prospecting ? knobs.prospeccaoDias : null;

  if (!insideWindow(wall, knobs, window, prospectingDays)) {
    const nextAllowedAt = addMs(
      nextWindowOpen(now, knobs, window, prospectingDays),
      jitterOf(rng, knobs),
    );
    const name = prospecting ? 'prospecção' : response ? 'resposta' : 'envio';
    const days = prospecting
      ? `, dias ${daysToText(knobs.prospeccaoDias)}`
      : knobs.allowSunday
        ? ''
        : ', no Sunday';
    return {
      allow: false,
      code: 'outside_window',
      nextAllowedAt,
      reason:
        `outside the ${name} window (${window.start}h-${window.end}h${days}, ${knobs.timezone}); schedule for ${formatInTz(nextAllowedAt, knobs.timezone)} (window opening + jitter)`,
    };
  }



  if (!banRisk) return { allow: true, waitMs: 0 };



  if (!prospecting && response) return { allow: true, waitMs: throttleWaitMs(now, state, knobs, rng) };

  // Clamp em >= 0: number_activated_at no futuro (typo do admin / clock skew
  // daemon↔DB) cai no degrau MAIS conservador — warm-up falha FECHADO, nunca …
  const ageDays = state.numberActivatedAt
    ? Math.max(0, Math.floor((now.getTime() - state.numberActivatedAt.getTime()) / DAY_MS))
    : 0;
  const wCap = warmupCapFor(ageDays, knobs.warmupDailyCaps);
  const effectiveCap = Math.min(wCap ?? Infinity, crmDailyLimit ?? Infinity);
  if (state.sentToday >= effectiveCap) {
    const nextAllowedAt = addMs(nextDayOpen(now, knobs, prospectingDays), jitterOf(rng, knobs));
    const isWarmup = wCap !== null && wCap < (crmDailyLimit ?? Infinity);
    return {
      allow: false,
      code: isWarmup ? 'warmup_cap' : 'daily_cap',
      nextAllowedAt,
      reason: isWarmup
        ? `warm-up cap reached (${wCap}/day for a number ${ageDays} day(s) old); schedule for ${formatInTz(nextAllowedAt, knobs.timezone)} (next opening + jitter)`
        : `the number's daily cap reached (${effectiveCap}/day, CRM limit); schedule for ${formatInTz(nextAllowedAt, knobs.timezone)} (next opening + jitter)`,
    };
  }

  return { allow: true, waitMs: throttleWaitMs(now, state, knobs, rng) };
}


function throttleWaitMs(
  now: Date,
  state: PacingState,
  knobs: PacingKnobs,
  rng: () => number,
): number {
  if (!state.lastSentAt) return 0;
  const requiredGapMs = knobs.throttleMs + jitterOf(rng, knobs);
  return Math.max(0, requiredGapMs - (now.getTime() - state.lastSentAt.getTime()));
}


export function warmupCapFor(ageDays: number, steps: WarmupStep[]): number | null {
  let cap: number | null = steps[0]?.cap ?? null;
  for (const step of steps) {
    if (ageDays >= step.minAgeDays) cap = step.cap;
  }
  return cap;
}

function jitterOf(rng: () => number, knobs: PacingKnobs): number {
  return Math.floor(rng() * (knobs.jitterMaxMs + 1));
}

function addMs(d: Date, ms: number): Date {
  return new Date(d.getTime() + ms);
}




interface Wall {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
  weekday: string; // 'Sun'..'Sat'
}

function wallClock(instant: Date, timezone: string): Wall {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
  }).formatToParts(instant);
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return {
    y: Number(get('year')),
    mo: Number(get('month')),
    d: Number(get('day')),
    h: Number(get('hour')) % 24,
    mi: Number(get('minute')),
    s: Number(get('second')),
    weekday: get('weekday'),
  };
}


function instantFromWall(y: number, mo: number, d: number, h: number, timezone: string): Date {
  const targetAsUtc = Date.UTC(y, mo - 1, d, h);
  let guess = targetAsUtc;
  for (let i = 0; i < 2; i += 1) {
    const w = wallClock(new Date(guess), timezone);
    const guessAsUtc = Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s);
    guess += targetAsUtc - guessAsUtc;
  }
  return new Date(guess);
}


export function dayStartInTz(instant: Date, timezone: string): Date {
  const w = wallClock(instant, timezone);
  return instantFromWall(w.y, w.mo, w.d, 0, timezone);
}


export function janelaDeEnvioAberta(
  now: Date,
  knobs: PacingKnobs,
  response = false,
): boolean {
  return insideWindow(wallClock(now, knobs.timezone), knobs, pacingWindow(knobs, response));
}


export function proximaAberturaDaJanela(
  now: Date,
  knobs: PacingKnobs,
  response = false,
  rng: () => number = Math.random,
): Date {
  return addMs(
    nextWindowOpen(now, knobs, pacingWindow(knobs, response)),
    jitterOf(rng, knobs),
  );
}


function pacingWindow(
  knobs: PacingKnobs,
  response: boolean,
): { start: number; end: number } {
  if (!response) return { start: knobs.windowStartHour, end: knobs.windowEndHour };
  return { start: knobs.respostaStartHour, end: knobs.respostaEndHour };
}


const DAY_BY_NAME: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const SHORT_DAY_NAME = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'] as const;


function daysToText(days: number[]): string {
  return days.map((d) => SHORT_DAY_NAME[d] ?? String(d)).join(',');
}


function validDays(days?: number[] | null): number[] | null {
  return days && days.length > 0 ? days : null;
}

function insideWindow(
  wall: Wall,
  knobs: PacingKnobs,
  window: { start: number; end: number },
  prospectingDays?: number[] | null,
): boolean {
  const days = validDays(prospectingDays);
  if (days) {


    if (!days.includes(DAY_BY_NAME[wall.weekday] ?? -1)) return false;
    return wall.h >= window.start && wall.h < window.end;
  }
  if (!knobs.allowSunday && wall.weekday === 'Sun') return false;
  return wall.h >= window.start && wall.h < window.end;
}


function nextWindowOpen(
  now: Date,
  knobs: PacingKnobs,
  window: { start: number; end: number } = { start: knobs.windowStartHour, end: knobs.windowEndHour },
  prospectingDays?: number[] | null,
): Date {
  const days = validDays(prospectingDays);
  const w = wallClock(now, knobs.timezone);
  for (let add = 0; ; add += 1) {

    const candidate = instantFromWall(w.y, w.mo, w.d + add, window.start, knobs.timezone);
    if (candidate.getTime() <= now.getTime()) continue;
    const weekday = wallClock(candidate, knobs.timezone).weekday;
    if (days) {
      if (!days.includes(DAY_BY_NAME[weekday] ?? -1)) continue;
    } else if (!knobs.allowSunday && weekday === 'Sun') continue;
    return candidate;
  }
}


function nextDayOpen(now: Date, knobs: PacingKnobs, prospectingDays?: number[] | null): Date {
  const days = validDays(prospectingDays);
  const w = wallClock(now, knobs.timezone);
  for (let add = 1; ; add += 1) {
    const candidate = instantFromWall(w.y, w.mo, w.d + add, knobs.windowStartHour, knobs.timezone);
    const weekday = wallClock(candidate, knobs.timezone).weekday;
    if (days) {
      if (!days.includes(DAY_BY_NAME[weekday] ?? -1)) continue;
    } else if (!knobs.allowSunday && weekday === 'Sun') continue;
    return candidate;
  }
}


export function janelaDeProspeccaoAberta(now: Date, knobs: PacingKnobs): boolean {
  return insideWindow(
    wallClock(now, knobs.timezone),
    knobs,
    { start: knobs.windowStartHour, end: knobs.windowEndHour },
    knobs.prospeccaoDias,
  );
}


export function proximaAberturaDaProspeccao(
  now: Date,
  knobs: PacingKnobs,
  rng: () => number = Math.random,
): Date {
  return addMs(
    nextWindowOpen(
      now,
      knobs,
      { start: knobs.windowStartHour, end: knobs.windowEndHour },
      knobs.prospeccaoDias,
    ),
    jitterOf(rng, knobs),
  );
}


function formatInTz(instant: Date, timezone: string): string {

  return `${new Intl.DateTimeFormat('sv-SE', {
    timeZone: timezone,
    dateStyle: 'short',
    timeStyle: 'medium',
  }).format(instant)} (${timezone})`;
}
