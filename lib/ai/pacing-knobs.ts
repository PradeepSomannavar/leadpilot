
import { z } from "zod";

import {
  KNOB_BOUNDS,
  PACING_DEFAULTS,
  type PacingKnobs,
} from "@/lib/agent-engine/pacing/defaults";
import { warmupCapFor } from "@/lib/agent-engine/pacing/engine";
import { windowTimeZone, parseProspectingDays, parseWarmupCaps } from "@/lib/agent-engine/pacing/store";

function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}


export const DAILY_LIMIT_BOUNDS = { min: 1, max: 10_000 } as const;


const MAX_ADVANCE_MS = 14 * 3_600_000;


function dayInUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}


export function diaDeHojeLocal(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}


export function diaDeclaradoJaComecou(iso: string, now: Date = new Date()): boolean {
  const instant = Date.parse(iso);
  if (!Number.isFinite(instant)) return false;
  return dayInUtc(instant) <= dayInUtc(now.getTime() + MAX_ADVANCE_MS);
}


export const pacingKnobsUpdateSchema = z
  .object({
    channel_session_id: z.string().uuid(),
    throttle_ms: z.number().int().min(0).max(KNOB_BOUNDS.intervalMaxMs).nullable().optional(),
    jitter_max_ms: z.number().int().min(0).max(KNOB_BOUNDS.intervalMaxMs).nullable().optional(),

    atraso_notar_ms: z.number().int().min(0).max(KNOB_BOUNDS.intervalMaxMs).nullable().optional(),
    ms_por_caractere: z.number().int().min(0).max(KNOB_BOUNDS.msPorCaractereMax).nullable().optional(),
    atraso_minimo_ms: z.number().int().min(0).max(KNOB_BOUNDS.intervalMaxMs).nullable().optional(),
    atraso_maximo_ms: z.number().int().min(0).max(KNOB_BOUNDS.atrasoMaximoMsMax).nullable().optional(),
    window_start_hour: z.number().int().min(0).max(KNOB_BOUNDS.hourLastStart).nullable().optional(),
    window_end_hour: z.number().int().min(1).max(KNOB_BOUNDS.hourEnd).nullable().optional(),

    resposta_start_hour: z.number().int().min(0).max(KNOB_BOUNDS.hourLastStart).nullable().optional(),
    resposta_end_hour: z.number().int().min(1).max(KNOB_BOUNDS.hourEnd).nullable().optional(),
    allow_sunday: z.boolean().nullable().optional(),

    prospeccao_dias: z.array(z.number().int().min(0).max(6)).min(1).max(7).optional(),
    timezone: z
      .string()
      .refine(isValidTimezone, "invalid IANA timezone (e.g.: America/New_York)")
      .nullable()
      .optional(),
    daily_message_limit: z
      .number()
      .int()
      .min(DAILY_LIMIT_BOUNDS.min)
      .max(DAILY_LIMIT_BOUNDS.max)
      .optional(),

    number_activated_at: z
      .string()
      .datetime({ offset: true })
      .refine(
        (iso) => diaDeclaradoJaComecou(iso),
        "the date is from a day that hasn't started anywhere in the world yet",
      )
      .nullable()
      .optional(),

    skip_warmup: z.boolean().optional(),
  })
  .strict();

export type PacingKnobsUpdate = z.infer<typeof pacingKnobsUpdateSchema>;

export interface ChannelKnobsRow {
  throttle_ms: number | null;
  jitter_max_ms: number | null;
  window_start_hour: number | null;
  window_end_hour: number | null;

  resposta_start_hour?: number | null;
  resposta_end_hour?: number | null;

  atraso_notar_ms?: number | null;
  ms_por_caractere?: number | null;
  atraso_minimo_ms?: number | null;
  atraso_maximo_ms?: number | null;
  allow_sunday: boolean | null;

  prospeccao_dias?: number[] | null;
  timezone: string | null;
  warmup_daily_caps: unknown;

  number_activated_at?: string | null;
}


export function windowIsValid(startHour: number, endHour: number): boolean {
  return startHour < endHour;
}


export function effectiveKnobs(row: ChannelKnobsRow | null, orgTimezone?: string | null): PacingKnobs {
  return {
    throttleMs: row?.throttle_ms ?? PACING_DEFAULTS.throttleMs,
    jitterMaxMs: row?.jitter_max_ms ?? PACING_DEFAULTS.jitterMaxMs,
    atrasoNotarMs: row?.atraso_notar_ms ?? PACING_DEFAULTS.atrasoNotarMs,
    msPorCaractere: row?.ms_por_caractere ?? PACING_DEFAULTS.msPorCaractere,
    atrasoMinimoMs: row?.atraso_minimo_ms ?? PACING_DEFAULTS.atrasoMinimoMs,
    atrasoMaximoMs: row?.atraso_maximo_ms ?? PACING_DEFAULTS.atrasoMaximoMs,
    windowStartHour: row?.window_start_hour ?? PACING_DEFAULTS.windowStartHour,
    windowEndHour: row?.window_end_hour ?? PACING_DEFAULTS.windowEndHour,

    respostaStartHour: row?.resposta_start_hour ?? row?.window_start_hour ?? PACING_DEFAULTS.respostaStartHour,
    respostaEndHour: row?.resposta_end_hour ?? row?.window_end_hour ?? PACING_DEFAULTS.respostaEndHour,
    allowSunday: row?.allow_sunday ?? PACING_DEFAULTS.allowSunday,


    prospeccaoDias: parseProspectingDays(row?.prospeccao_dias) ?? PACING_DEFAULTS.prospeccaoDias,
    timezone: windowTimeZone(row?.timezone, orgTimezone),
    warmupDailyCaps: parseWarmupCaps(row?.warmup_daily_caps) ?? PACING_DEFAULTS.warmupDailyCaps,
  };
}


export const WARMUP_PULADO = [{ minAgeDays: 0, cap: null }] as const;


export function warmupEstaPulado(row: ChannelKnobsRow | null): boolean {
  const caps = parseWarmupCaps(row?.warmup_daily_caps);
  return caps?.length === 1 && caps[0]?.minAgeDays === 0 && caps[0]?.cap === null;
}


export function idadeEmDias(
  row: Pick<ChannelKnobsRow, "number_activated_at"> | null,
  now: Date = new Date(),
): number {
  const iso = row?.number_activated_at;
  if (!iso) return 0;
  const ms = now.getTime() - new Date(iso).getTime();
  return Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 86_400_000)) : 0;
}


export function numeroJaAquecido(
  row: Pick<ChannelKnobsRow, "number_activated_at" | "warmup_daily_caps"> | null,
  now: Date = new Date(),
): boolean {
  const tiers = parseWarmupCaps(row?.warmup_daily_caps) ?? PACING_DEFAULTS.warmupDailyCaps;
  return warmupCapFor(idadeEmDias(row, now), tiers) === null;
}


export function knobsView(
  row: ChannelKnobsRow | null,
  now: Date = new Date(),
  orgTimezone?: string | null,
) {
  const effective = effectiveKnobs(row, orgTimezone);
  const days = idadeEmDias(row, now);
  return {
    effective: effective,
    overrides: row,
    defaults: PACING_DEFAULTS,
    bounds: { ...KNOB_BOUNDS, daily_limit: DAILY_LIMIT_BOUNDS },
    warmup: {
      number_activated_at: row?.number_activated_at ?? null,
      age_days: days,
      skipped: warmupEstaPulado(row),

      cap_today: warmupCapFor(days, effective.warmupDailyCaps),
    },
  };
}


export function valorDeOverride(screenValue: boolean, defaultValue: boolean): boolean | null {
  return screenValue === defaultValue ? null : screenValue;
}
